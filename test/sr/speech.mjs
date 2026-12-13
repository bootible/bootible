// Everything NVDA says, as it says it.
//
// Guidepup logs only what NVDA says in a short window after each of its own
// actions, and by default only the first phrase of that. Anything said later is
// never logged: a dialog that opens once the app hears back from its service, the
// title that takes focus when a write ends, or the field read after a region's
// name. The test once took that silence for the app's. This joins the same NVDA
// Remote channel that Guidepup uses and keeps every phrase NVDA sends.
import { existsSync, readFileSync } from "node:fs";
import { createRequire } from "node:module";
import { dirname, join } from "node:path";
import { connect } from "node:tls";

const require = createRequire(import.meta.url);
const { getGuidepupNVDAInstallationPath } = require(
  "@guidepup/guidepup/lib/windows/NVDA/getGuidepupNVDAInstallationPath.js",
);
const { NVDA_HOST, NVDA_PORT } = require("@guidepup/guidepup/lib/windows/NVDA/constants.js");

/** How long to wait for NVDA Remote to let the listener in. */
const JOIN_MS = 15000;

/** The certificate of the relay inside Guidepup's copy of NVDA. */
function relayCertificate() {
  const exe = getGuidepupNVDAInstallationPath();
  if (!exe) throw new Error("Guidepup's NVDA is not installed. Run: npx guidepup install nvda");
  const config = join(dirname(exe), "userConfig");
  const relay = join(config, "remoteAccess", "localRelay", "NvdaRemoteRelay.pem");
  const legacy = join(config, "addons", "remote", "globalPlugins", "remoteClient", "server.pem");
  return readFileSync(existsSync(relay) ? relay : legacy);
}

/**
 * Start listening. Call once NVDA is running. `phrases` grows as NVDA speaks, one
 * entry for each thing it says, its parts joined with ", ".
 */
export function listen() {
  const phrases = [];
  return new Promise((resolve, reject) => {
    const socket = connect(
      NVDA_PORT,
      NVDA_HOST,
      // The relay's certificate is self-signed for its own name, not 127.0.0.1.
      { ca: [relayCertificate()], checkServerIdentity: () => undefined },
      () => {
        socket.write(
          `${JSON.stringify({ type: "join", connection_type: "master", channel: "guidepup" })}\n`,
        );
        socket.write(`${JSON.stringify({ type: "protocol_version", version: 2 })}\n`);
      },
    );
    const timer = setTimeout(() => {
      socket.destroy();
      reject(new Error(`NVDA Remote did not let the speech listener in within ${JOIN_MS} ms.`));
    }, JOIN_MS);
    socket.setEncoding("utf8");
    socket.on("error", (error) => {
      clearTimeout(timer);
      reject(error);
    });
    let pending = "";
    socket.on("data", (chunk) => {
      pending += chunk;
      const lines = pending.split("\n");
      pending = lines.pop() ?? "";
      for (const line of lines) {
        let message;
        try {
          message = JSON.parse(line);
        } catch {
          continue;
        }
        if (message.type === "channel_joined") {
          clearTimeout(timer);
          resolve({ phrases, close: () => socket.destroy() });
        } else if (message.type === "speak" && Array.isArray(message.sequence)) {
          const parts = message.sequence
            .filter((part) => typeof part === "string")
            .map((part) => part.trim().replaceAll(/\s\s+/g, " "))
            .filter((part) => part !== "");
          if (parts.length > 0) phrases.push(parts.join(", "));
        }
      }
    });
  });
}
