// Starts the built desktop app on a throwaway profile and talks to its window
// over the Chrome DevTools Protocol, so the checks see what Chromium renders:
// real styles, real focus, real media queries. Nothing here touches the user's
// own profile, Temp folder or drives.
import { spawn } from "node:child_process";
import { mkdir, mkdtemp, rm } from "node:fs/promises";
import { createRequire } from "node:module";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";

const here = dirname(fileURLToPath(import.meta.url));
const appDir = join(here, "../../packages/app");
const require = createRequire(import.meta.url);

const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

/** Launch the app at a screen and connect to its window.
 *  `exe` starts a packaged build instead of the built sources. */
export async function launch({ view = "platform", port = 9412, exe } = {}) {
  const work = await mkdtemp(join(tmpdir(), "bootible-a11y-"));
  const temp = join(work, "temp");
  await mkdir(temp, { recursive: true });
  const flags = [`--user-data-dir=${join(work, "profile")}`, `--remote-debugging-port=${port}`];
  const child = spawn(exe ?? require("electron"), exe ? flags : [appDir, ...flags], {
    env: { ...process.env, BOOTIBLE_VIEW: view, TEMP: temp, TMP: temp },
    stdio: "ignore",
  });

  let target;
  for (let i = 0; i < 60 && !target; i++) {
    await sleep(500);
    try {
      const list = await (await fetch(`http://127.0.0.1:${port}/json`)).json();
      target = list.find((t) => t.type === "page");
    } catch {}
  }
  if (!target) {
    child.kill();
    throw new Error("The app did not open a window.");
  }

  const ws = new WebSocket(target.webSocketDebuggerUrl);
  const pending = new Map();
  let id = 0;
  // Protocol events (Runtime.exceptionThrown and the like), oldest first.
  const events = [];
  ws.onmessage = (m) => {
    const d = JSON.parse(m.data);
    if (d.method) events.push(d);
    pending.get(d.id)?.(d);
    pending.delete(d.id);
  };
  await new Promise((resolve, reject) => {
    ws.onopen = resolve;
    ws.onerror = reject;
  });

  /** One protocol command; rejects with the protocol's own message. */
  const send = (method, params = {}) =>
    new Promise((resolve, reject) => {
      const n = ++id;
      pending.set(n, (d) =>
        d.error ? reject(new Error(`${method}: ${d.error.message}`)) : resolve(d.result),
      );
      ws.send(JSON.stringify({ id: n, method, params }));
    });

  /** Run an expression in the page and return its value. */
  const evaluate = async (expression) => {
    const r = await send("Runtime.evaluate", {
      expression,
      awaitPromise: true,
      returnByValue: true,
    });
    if (r.exceptionDetails) {
      throw new Error(r.exceptionDetails.exception?.description ?? r.exceptionDetails.text);
    }
    return r.result.value;
  };

  const close = async () => {
    ws.close();
    child.kill();
    await sleep(500);
    await rm(work, { recursive: true, force: true, maxRetries: 5, retryDelay: 300 }).catch(
      () => {},
    );
  };

  // Let the first screen settle (fonts, the account check).
  await sleep(2500);
  return { send, evaluate, close, sleep, events };
}
