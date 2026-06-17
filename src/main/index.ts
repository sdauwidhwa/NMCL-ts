import path from "node:path";
import { fileURLToPath } from "node:url";

import { app, BrowserWindow, Menu } from "electron";

import { registerGeneratedIpc } from "../generated/main-ipc.js";

const dirname = path.dirname(fileURLToPath(import.meta.url));

app.disableHardwareAcceleration();
registerGeneratedIpc();

async function createWindow(): Promise<void> {
  const window = new BrowserWindow({
    width: 900,
    height: 700,
    autoHideMenuBar: true,
    webPreferences: {
      contextIsolation: true,
      nodeIntegration: false,
      preload: path.join(dirname, "..", "preload.cjs"),
    },
  });

  const devServerUrl = getArgValue("dev-server-url") ?? process.env.VITE_DEV_SERVER_URL;
  if (devServerUrl) {
    await window.loadURL(devServerUrl);
    window.webContents.openDevTools();
    return;
  }

  await window.loadFile(path.join(dirname, "..", "renderer", "index.html"));
}

app.whenReady().then(async () => {
  Menu.setApplicationMenu(null);
  await createWindow();

  app.on("activate", () => {
    if (BrowserWindow.getAllWindows().length === 0) {
      void createWindow();
    }
  });
});

app.on("window-all-closed", () => {
  if (process.platform !== "darwin") {
    app.quit();
  }
});

function getArgValue(name: string): string | null {
  const prefix = `--${name}=`;
  return process.argv.find((arg) => arg.startsWith(prefix))?.slice(prefix.length) ?? null;
}
