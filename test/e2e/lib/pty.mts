// Run a script in a terminal on the guest and answer its questions, the way a
// person at the Deck's Konsole would. A plain `ssh … bash` has no terminal, so a
// script there can't read /dev/tty and sudo can't ask for its password. This
// feeder gives the script its own pseudo-terminal, watches what it prints and
// types the answer to each question it knows. It runs on the guest under
// python3, which every SteamOS and Bazzite image has.

/** One question and the reply typed when it appears. */
export interface Answer {
  /** Name the count of times it was asked goes under. */
  name: string;
  /** Python regular expression matched against what the script printed. */
  match: string;
  /** Typed as it is: end it with "\n" for a line. */
  reply: string;
}

export interface FeedSpec {
  argv: string[];
  answers: Answer[];
  timeoutSec: number;
}

/** The feeder. Reads one line of JSON (a FeedSpec) on stdin, so no answer is on
 *  a command line. Prints everything the script printed, then
 *  `ASKED=<json counts>` and `EXIT=<code>`. Each question is answered after a
 *  short pause, once the script is waiting for it. */
export const FEEDER_PY = String.raw`import json, os, pty, re, select, sys, time
spec = json.loads(sys.stdin.readline())
answers = spec["answers"]
asked = {a["name"]: 0 for a in answers}
pid, fd = pty.fork()
if pid == 0:
    os.execvp(spec["argv"][0], spec["argv"])
seen = ""
timed_out = True
deadline = time.time() + spec["timeoutSec"]
while time.time() < deadline:
    ready, _, _ = select.select([fd], [], [], 1)
    if not ready:
        continue
    try:
        data = os.read(fd, 4096)
    except OSError:
        timed_out = False
        break
    if not data:
        timed_out = False
        break
    text = data.decode("utf-8", "replace")
    sys.stdout.write(text)
    sys.stdout.flush()
    seen = (seen + text)[-8192:]
    while True:
        hits = [(m.start(), m.end(), a) for a in answers for m in [re.search(a["match"], seen)] if m]
        if not hits:
            break
        _, end, a = min(hits, key=lambda h: h[0])
        seen = seen[end:]
        asked[a["name"]] += 1
        time.sleep(0.5)
        os.write(fd, a["reply"].encode())
if timed_out:
    os.kill(pid, 9)
    print("\nTIMED OUT after %d s" % spec["timeoutSec"])
_, status = os.waitpid(pid, 0)
print("\nASKED=" + json.dumps(asked))
print("EXIT=%d" % os.waitstatus_to_exitcode(status))
`;

/** Where the case puts the feeder on the guest. */
export const FEEDER_PATH = "~/bootible-feed.py";

/** The command that runs the feeder; the FeedSpec goes on its stdin. */
export const FEED_COMMAND = `python3 ${FEEDER_PATH}`;

/** stdin for FEED_COMMAND. */
export function feedInput(spec: FeedSpec): string {
  return `${JSON.stringify(spec)}\n`;
}

/** The counts and exit code the feeder printed last, or null where it printed none. */
export function readFeed(out: string): { asked: Record<string, number> | null; exit: number | null } {
  const asked = [...out.matchAll(/^ASKED=(\{.*\})\s*$/gm)].at(-1)?.[1];
  const exit = [...out.matchAll(/^EXIT=(-?\d+)\s*$/gm)].at(-1)?.[1];
  let counts: Record<string, number> | null = null;
  try {
    counts = asked ? (JSON.parse(asked) as Record<string, number>) : null;
  } catch {
    counts = null;
  }
  return { asked: counts, exit: exit === undefined ? null : Number(exit) };
}
