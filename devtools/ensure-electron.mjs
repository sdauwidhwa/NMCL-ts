import { execFileSync } from "node:child_process";
import fs from "node:fs";
import { createRequire } from "node:module";
import os from "node:os";
import path from "node:path";
import { pathToFileURL } from "node:url";

const require = createRequire(import.meta.url);

export async function ensureElectronInstalled() {
  const electronPackagePath = require.resolve("electron/package.json");
  const electronRoot = path.dirname(electronPackagePath);
  const { version } = JSON.parse(fs.readFileSync(electronPackagePath, "utf8"));
  const platformPath = getPlatformPath();
  const binaryPath = path.join(electronRoot, "dist", platformPath);
  const pathFile = path.join(electronRoot, "path.txt");

  if (isUsable(binaryPath, pathFile, platformPath)) {
    return binaryPath;
  }

  console.warn("Electron binary is missing or incomplete; repairing node_modules/electron.");
  const zipPath = await getElectronZip(version, electronRoot);

  fs.rmSync(path.join(electronRoot, "dist"), { recursive: true, force: true });
  fs.mkdirSync(path.join(electronRoot, "dist"), { recursive: true });
  await extractZip(zipPath, path.join(electronRoot, "dist"));
  fs.writeFileSync(pathFile, platformPath);

  if (!isUsable(binaryPath, pathFile, platformPath)) {
    throw new Error(
      `Electron repair did not produce ${binaryPath}. Try deleting node_modules/electron and running npm install again.`,
    );
  }

  return binaryPath;
}

if (process.argv[1] && import.meta.url === pathToFileURL(path.resolve(process.argv[1])).href) {
  const binaryPath = await ensureElectronInstalled();
  console.log(binaryPath);
}

function isUsable(binaryPath, pathFile, platformPath) {
  try {
    return fs.existsSync(binaryPath) && fs.readFileSync(pathFile, "utf8") === platformPath;
  } catch {
    return false;
  }
}

async function getElectronZip(version, electronRoot) {
  const { downloadArtifact } = require("@electron/get");
  return downloadArtifact({
    version,
    artifactName: "electron",
    platform: process.env.npm_config_platform || process.platform,
    arch: process.env.npm_config_arch || process.arch,
    checksums: require(path.join(electronRoot, "checksums.json")),
  });
}

async function extractZip(zipPath, targetDir) {
  try {
    execFileSync("unzip", ["-oq", zipPath, "-d", targetDir], { stdio: "inherit" });
    return;
  } catch (error) {
    console.warn(`System unzip failed; falling back to extract-zip. ${formatError(error)}`);
  }

  const extractZipPackage = require("extract-zip");
  await extractZipPackage(zipPath, { dir: targetDir });
}

function getPlatformPath() {
  const platform = process.env.npm_config_platform || os.platform();

  switch (platform) {
    case "mas":
    case "darwin":
      return "Electron.app/Contents/MacOS/Electron";

    case "freebsd":
    case "openbsd":
    case "linux":
      return "electron";

    case "win32":
      return "electron.exe";
      
    default:
      throw new Error(`Electron builds are not available on platform: ${platform}`);
  }
}

function formatError(error) {
  return error instanceof Error ? error.message : String(error);
}
