#!/usr/bin/env node
// `npm run start:lan`: serve the production build to every device on your network (your phone),
// behind the passcode. `npm start` stays on 127.0.0.1. Refuses to start without
// PERSONAL_OS_PASSCODE (8 characters or more), read from the environment or .env.local like Next
// reads it; src/proxy.ts then asks every new device for it once (README, "Use it from your phone").
//
//   PORT=3100 npm run start:lan        (extra arguments go to `next start`)

import { spawn } from "node:child_process";
import { createRequire } from "node:module";
import os from "node:os";
import process from "node:process";
import { fileURLToPath } from "node:url";

const require = createRequire(import.meta.url);
const root = fileURLToPath(new URL("..", import.meta.url));
require("@next/env").loadEnvConfig(root, false, { info: () => {}, error: console.error });

const passcode = process.env.PERSONAL_OS_PASSCODE?.trim() ?? "";
if (passcode.length < 8) {
  console.error(
    [
      "Personal OS won't open to your network without a passcode.",
      "Add a passcode of 8 characters or more to .env.local, then run this again:",
      "",
      "  PERSONAL_OS_PASSCODE=pick-something-long",
      "",
      "Every device asks for it once. `npm start` keeps the app on this computer only.",
    ].join("\n"),
  );
  process.exit(1);
}

const args = process.argv.slice(2);
const flag = args.findIndex((a) => a === "-p" || a === "--port");
const port = flag >= 0 ? args[flag + 1] : process.env.PORT || "3000";
const lan = Object.values(os.networkInterfaces())
  .flat()
  .filter((a) => a && a.family === "IPv4" && !a.internal)
  .map((a) => `http://${a.address}:${port}`);
// The .local name survives a new address from the router. Other names are refused (src/lib/guard.ts).
if (lan.length && os.hostname().toLowerCase().endsWith(".local")) lan.push(`http://${os.hostname()}:${port}`);
console.log(lan.length ? `On your phone, open ${lan.join(" or ")} and enter the passcode.` : "No network address found: is this computer on Wi-Fi?");
// A refused device is told to look here, since the page it gets never names a setting (docs/DESIGN.md §6 rule 8).
console.log("Other names are refused. To allow one, such as a Tailscale name, add it to PERSONAL_OS_LAN_HOSTS in .env.local (comma-separated), then restart.");

const next = spawn(process.execPath, [require.resolve("next/dist/bin/next"), "start", "-H", "0.0.0.0", ...args], { stdio: "inherit", cwd: root });
next.on("exit", (code, signal) => process.exit(signal ? 1 : (code ?? 0)));
for (const sig of ["SIGINT", "SIGTERM"]) process.on(sig, () => next.kill(sig));
