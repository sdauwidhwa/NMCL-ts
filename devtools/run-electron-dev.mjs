import { createRequire } from "node:module";
import { spawn } from "node:child_process";

import { ensureElectronInstalled } from "./ensure-electron.mjs";

const require = createRequire(import.meta.url);
await ensureElectronInstalled();
const electronBinary = require("electron");

const env = {
  ...process.env,
  VITE_DEV_SERVER_URL: "http://127.0.0.1:5173",
};

delete env.ELECTRON_RUN_AS_NODE;
delete env.ELECTRON_NO_ATTACH_CONSOLE;

const child = spawn(electronBinary, ["--disable-gpu", "."], {
  env,
  stdio: "inherit",
});

child.on("exit", (code, signal) => {
  if (signal) {
    process.kill(process.pid, signal);
    return;
  }

  process.exit(code ?? 0);
});

child.on("error", (error) => {
  console.error(error);
  process.exit(1);
});
