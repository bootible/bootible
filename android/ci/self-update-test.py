#!/usr/bin/env python3
"""bootible updating itself, end to end, on an emulator.

Run by .github/workflows/android.yml (job self-update) inside
reactivecircus/android-emulator-runner, from android/:

    python3 ci/self-update-test.py <apks> <code A> <code B>

<apks> holds three debug builds made with BOOTIBLE_CI_SELF_UPDATE_FEED set to
this script's feed (http://10.0.2.2:8765, the CI machine as the emulator sees it):

    a.apk      version A, signed with the repo's debug key
    b.apk      version B, signed with the same key
    other.apk  version B, signed with another key

The feed answers the GitHub releases API with one release whose
bootible-android.apk is whichever build the step serves.

1. Served B signed with another key, A must not offer it: it says the update is
   signed with a different key, shows no "Install update", and stays A.
2. Served B, A shows "Install update". Pressing it brings up Android's package
   installer; confirming it leaves B installed.

The app is read the way a person sees it: through the screen (uiautomator dump)
and taps (input tap). Nothing in the app is switched on for the test beyond the
feed address the debug builds were made with.
"""
import json
import os
import re
import subprocess
import sys
import threading
import time
import xml.etree.ElementTree as ET
from http.server import BaseHTTPRequestHandler, ThreadingHTTPServer
from pathlib import Path

PKG = "dev.bootible.android"
PORT = 8765
FEED = f"http://10.0.2.2:{PORT}"
REPORTS = Path("build-reports/self-update")

apks = Path(sys.argv[1])
code_a, code_b = int(sys.argv[2]), int(sys.argv[3])
served = {"apk": None, "tag": None}
asked = {"releases": 0}


class Feed(BaseHTTPRequestHandler):
    def do_GET(self):
        path = self.path.split("?")[0]
        if path == "/repos/bootible/bootible/releases":
            asked["releases"] += 1
            body = json.dumps([
                {
                    "tag_name": served["tag"],
                    "draft": False,
                    "prerelease": True,
                    "assets": [{"name": "bootible-android.apk", "browser_download_url": f"{FEED}/bootible-android.apk"}],
                }
            ]).encode()
            kind = "application/json"
        elif path == "/bootible-android.apk":
            body = served["apk"].read_bytes()
            kind = "application/vnd.android.package-archive"
        else:
            self.send_error(404)
            return
        self.send_response(200)
        self.send_header("Content-Type", kind)
        self.send_header("Content-Length", str(len(body)))
        self.end_headers()
        self.wfile.write(body)

    def log_message(self, fmt, *args):
        print(f"feed: {self.command} {self.path} -> {args[1] if len(args) > 1 else ''}", flush=True)


def adb(*args, check=True):
    r = subprocess.run(["adb", *args], capture_output=True, text=True, timeout=180)
    if check and r.returncode != 0:
        raise RuntimeError(f"adb {' '.join(args)}: {r.stderr or r.stdout}")
    return r.stdout


def version_code():
    m = re.search(r"versionCode=(\d+)", adb("shell", "dumpsys", "package", PKG, check=False))
    return int(m.group(1)) if m else None


def screen():
    """The screen's nodes as (text, content-desc, resource-id, package, centre).

    The emulator can put its own "isn't responding" dialog (its launcher, its
    system UI) over bootible. That says nothing about bootible, so Wait is tapped
    and the screen is read again. One that names bootible is left where it is.
    """
    nodes = dump()
    stuck = next((n for n in nodes if n[3] == "android" and "isn't responding" in n[0]), None)
    if stuck and "bootible" not in stuck[0].lower():
        wait = next((n for n in nodes if n[3] == "android" and n[0] == "Wait" and n[4]), None)
        if wait:
            print(f"emulator: {stuck[0]}; tapping Wait", flush=True)
            adb("shell", "input", "tap", str(wait[4][0]), str(wait[4][1]), check=False)
            time.sleep(1)
            nodes = dump()
    return nodes


def dump():
    adb("shell", "uiautomator", "dump", "/sdcard/ui.xml", check=False)
    raw = adb("exec-out", "cat", "/sdcard/ui.xml", check=False)
    try:
        root = ET.fromstring(raw[raw.find("<"):])
    except ET.ParseError:
        return []
    nodes = []
    for n in root.iter("node"):
        m = re.match(r"\[(\d+),(\d+)\]\[(\d+),(\d+)\]", n.get("bounds", ""))
        centre = ((int(m[1]) + int(m[3])) // 2, (int(m[2]) + int(m[4])) // 2) if m else None
        nodes.append((n.get("text", ""), n.get("content-desc", ""), n.get("resource-id", ""), n.get("package", ""), centre))
    return nodes


def wait_for(test, seconds):
    end = time.time() + seconds
    while time.time() < end:
        hit = test(screen())
        if hit:
            return hit
        time.sleep(2)
    return None


def text_node(pattern):
    rx = re.compile(pattern)
    return lambda nodes: next((n for n in nodes if rx.search(n[0]) or rx.search(n[1])), None)


def install_button(nodes):
    """The package installer's confirm button: the dialog's positive button."""
    for n in nodes:
        if "packageinstaller" in n[3] and (n[2] == "android:id/button1" or re.fullmatch(r"(?i)update|install", n[0])):
            return n
    return None


def start_fresh(apk):
    adb("uninstall", PKG, check=False)
    adb("install", str(apk))
    # Install unknown apps: the one-time permission a person grants bootible.
    adb("shell", "appops", "set", PKG, "REQUEST_INSTALL_PACKAGES", "allow")
    adb("shell", "input", "keyevent", "KEYCODE_WAKEUP")
    adb("shell", "wm", "dismiss-keyguard", check=False)
    adb("shell", "am", "start", "-W", "-n", f"{PKG}/.ui.MainActivity")


def serve(apk, code):
    served["apk"] = apk
    served["tag"] = f"v0.1.{code}"


results = []


def check(name, ok, detail=""):
    results.append((name, ok, detail))
    print(f"{'pass' if ok else 'FAIL'}  {name}{f' ({detail})' if detail else ''}", flush=True)
    if not ok:
        keep(name)


def keep(name):
    """The screen and the app's log, for the artifact."""
    REPORTS.mkdir(parents=True, exist_ok=True)
    slug = re.sub(r"[^a-z0-9]+", "-", name.lower()).strip("-")[:60]
    shot = subprocess.run(["adb", "exec-out", "screencap", "-p"], capture_output=True, timeout=60).stdout
    (REPORTS / f"{slug}.png").write_bytes(shot)
    (REPORTS / f"{slug}.xml").write_text(adb("exec-out", "cat", "/sdcard/ui.xml", check=False))


server = ThreadingHTTPServer(("127.0.0.1", PORT), Feed)
threading.Thread(target=server.serve_forever, daemon=True).start()
adb("logcat", "-c", check=False)

# 1. Another key: refused, with its reason, and nothing offered.
serve(apks / "other.apk", code_b)
# Just after boot the emulator's network can be down for a while, and the app
# checks once when it opens, so it is opened again until it reaches the feed.
for _ in range(4):
    start_fresh(apks / "a.apk")
    end = time.time() + 30
    while not asked["releases"] and time.time() < end:
        time.sleep(1)
    if asked["releases"]:
        break
check("A is installed", version_code() == code_a, f"versionCode {version_code()}")
check("A asks the feed for releases", asked["releases"] > 0)
refused = wait_for(text_node(r"signed with a different key"), 120)
check("an update signed with another key is refused, and says why", refused is not None)
check("no Install update is offered for it", text_node(r"^Install update$")(screen()) is None)
check("A stays installed", version_code() == code_a, f"versionCode {version_code()}")

# 2. The same key: offered, confirmed in Android's installer, installed.
serve(apks / "b.apk", code_b)
start_fresh(apks / "a.apk")
offer = wait_for(text_node(r"^Install update$"), 120)
check("Install update appears for B", offer is not None)
if offer:
    adb("shell", "input", "tap", str(offer[4][0]), str(offer[4][1]))
    confirm = wait_for(install_button, 60)
    check("Android's package installer asks to confirm", confirm is not None)
    if confirm:
        adb("shell", "input", "tap", str(confirm[4][0]), str(confirm[4][1]))
        end = time.time() + 120
        while time.time() < end and version_code() != code_b:
            time.sleep(2)
        check("B is installed after confirming", version_code() == code_b, f"versionCode {version_code()}")

server.shutdown()
print("::group::bootible's log")
print(adb("logcat", "-d", "-s", "bootible:*", check=False))
print("::endgroup::")

failed = [r for r in results if not r[1]]
summary = ["### bootible updating itself on the emulator (API 33)", ""]
summary += [f"- {'pass' if ok else 'FAIL'}: {name}{f' ({detail})' if detail else ''}" for name, ok, detail in results]
if os.environ.get("GITHUB_STEP_SUMMARY"):
    with open(os.environ["GITHUB_STEP_SUMMARY"], "a") as f:
        f.write("\n".join(summary) + "\n")
sys.exit(1 if failed else 0)
