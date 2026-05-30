import { spawn } from "node:child_process";
import fs from "node:fs";
import os from "node:os";
import path, { join as pjoin } from "node:path";

import { downloadFile, fetchJson, fetchText } from "../utils/common.js";
import {
  ensureManagedJavaRuntime,
  getManifestJavaRequirement,
  type LauncherProgress,
} from "./java-runtime.js";

const DIR_MC = pjoin(process.cwd(), ".minecraft");
const DIR_LIBS = pjoin(DIR_MC, "libraries");
const DIR_NEOFORGE_INSTALLERS = path.resolve(".temp", "neoforge-installers");
const NEOFORGE_MAVEN_BASE = "https://maven.neoforged.net";
const NEOFORGE_GAV_PATH = "net/neoforged/neoforge";
const NEOFORGE_VERSIONS_URL = `${NEOFORGE_MAVEN_BASE}/api/maven/versions/releases/${NEOFORGE_GAV_PATH}`;
const STABLE = "stable";
const NON_STABLE = "non-stable";

type SelectionOptions = {
  readonly candidates: Array<{ readonly id: string; readonly type: string }>;
  readonly filter_options: readonly string[];
  readonly initial_filter_options: readonly string[];
};

type NeoForgeVersionsResponse = {
  readonly versions?: readonly string[];
};

type MinecraftManifest = Record<string, any> & {
  readonly javaVersion?: {
    readonly component?: string;
    readonly majorVersion?: number;
  };
};

export type ListNeoForgeArg = {
  readonly vanilla: string;
};

export type EnsureNeoForgeClientInstallArg = {
  readonly minecraftVersion: string;
  readonly neoForgeVersion: string;
  readonly vanillaManifest: MinecraftManifest;
};

type RunNeoForgeInstallerArg = {
  readonly side: "client" | "server";
  readonly installerPath: string;
  readonly javaExecutablePath: string;
  readonly neoForgeVersion: string;
};

/**
 * @ipcApi
 * @parallel true
 */
export async function list_neoforge({ vanilla }: ListNeoForgeArg): Promise<SelectionOptions> {
  const response = await fetchJson<NeoForgeVersionsResponse>(NEOFORGE_VERSIONS_URL);
  const versions = (response.versions ?? [])
    .filter((version) => !version.startsWith("0"))
    .filter((version) => minecraftVersionFromNeoForgeVersion(version) === vanilla)
    .reverse();

  const hasStable = versions.some((version) => classifyNeoForgeVersion(version) === STABLE);
  return {
    candidates: versions.map((version) => ({
      id: version,
      type: classifyNeoForgeVersion(version),
    })),
    filter_options: [STABLE, NON_STABLE],
    initial_filter_options: [hasStable ? STABLE : NON_STABLE],
  };
}

export async function ensureNeoForgeClientInstall(
  { minecraftVersion, neoForgeVersion, vanillaManifest }: EnsureNeoForgeClientInstallArg,
  onProgress: (message: LauncherProgress) => void,
  abortSignal: AbortSignal,
): Promise<MinecraftManifest> {
  assertSafeNeoForgeVersion(neoForgeVersion);
  abortSignal.throwIfAborted();

  onProgress(["stage", { key: "java" }]);
  const javaRuntime = await ensureManagedJavaRuntime(
    getManifestJavaRequirement(vanillaManifest),
    onProgress,
    abortSignal,
  );

  onProgress(["stage", { key: "neoforgeInstaller", values: { version: neoForgeVersion } }]);
  const installerPath = await downloadNeoForgeInstaller(neoForgeVersion, abortSignal);
  const tempRoot = await fs.promises.mkdtemp(path.join(os.tmpdir(), "nmcl-neoforge-client-"));

  try {
    await fs.promises.writeFile(
      path.join(tempRoot, "launcher_profiles.json"),
      JSON.stringify({ profiles: {}, settings: {} }),
      "utf8",
    );
    await runNeoForgeInstaller(
      {
        side: "client",
        installerPath,
        javaExecutablePath: javaRuntime.executablePath,
        neoForgeVersion,
      },
      tempRoot,
      abortSignal,
    );
    abortSignal.throwIfAborted();

    await copyGeneratedLibraries(tempRoot);
    const manifestPath = path.join(
      tempRoot,
      "versions",
      `neoforge-${neoForgeVersion}`,
      `neoforge-${neoForgeVersion}.json`,
    );
    const manifest = JSON.parse(await fs.promises.readFile(manifestPath, "utf8")) as MinecraftManifest;
    if (manifest.inheritsFrom !== minecraftVersion) {
      throw new Error(
        `NeoForge ${neoForgeVersion} targets ${String(manifest.inheritsFrom)}, not ${minecraftVersion}.`,
      );
    }
    return manifest;
  } finally {
    await fs.promises.rm(tempRoot, { force: true, recursive: true });
  }
}

async function downloadNeoForgeInstaller(
  neoForgeVersion: string,
  abortSignal: AbortSignal,
): Promise<string> {
  const versionPath = encodeURIComponent(neoForgeVersion);
  const installerName = `neoforge-${neoForgeVersion}-installer.jar`;
  const installerUrl = `${NEOFORGE_MAVEN_BASE}/releases/${NEOFORGE_GAV_PATH}/${versionPath}/neoforge-${versionPath}-installer.jar`;
  const sha1 = (await fetchText(`${installerUrl}.sha1`, { signal: abortSignal })).trim().split(/\s+/)[0];
  if (!/^[a-fA-F0-9]{40}$/.test(sha1)) {
    throw new Error(`NeoForge installer SHA1 is invalid for ${neoForgeVersion}.`);
  }

  const installerPath = path.join(DIR_NEOFORGE_INSTALLERS, neoForgeVersion, installerName);
  return downloadFile(installerUrl, installerPath, { sha1: sha1.toLowerCase() }, abortSignal);
}

async function runNeoForgeInstaller(
  { installerPath, javaExecutablePath, neoForgeVersion, side }: RunNeoForgeInstallerArg,
  minecraftRoot: string,
  abortSignal: AbortSignal,
): Promise<void> {
  const installArg = side === "client" ? "--install-client" : "--install-server";
  const outputTail: string[] = [];
  await new Promise<void>((resolve, reject) => {
    const javaProcess = spawn(javaExecutablePath, ["-jar", installerPath, installArg, minecraftRoot], {
      cwd: minecraftRoot,
      stdio: ["ignore", "pipe", "pipe"],
    });

    const pushOutput = (type: "stdout" | "stderr", data: Buffer) => {
      for (const line of data.toString().split(/\r?\n/)) {
        if (line.length === 0) {
          continue;
        }
        outputTail.push(`${type}: ${line}`);
      }
      while (outputTail.length > 80) {
        outputTail.shift();
      }
    };

    const onAbort = () => {
      javaProcess.kill();
    };

    abortSignal.addEventListener("abort", onAbort, { once: true });
    javaProcess.stdout.on("data", (data: Buffer) => pushOutput("stdout", data));
    javaProcess.stderr.on("data", (data: Buffer) => pushOutput("stderr", data));
    javaProcess.on("error", (error) => {
      abortSignal.removeEventListener("abort", onAbort);
      reject(error);
    });
    javaProcess.on("close", (code) => {
      abortSignal.removeEventListener("abort", onAbort);
      try {
        abortSignal.throwIfAborted();
      } catch (error) {
        reject(error);
        return;
      }

      if (code === 0) {
        resolve();
        return;
      }

      const detail = outputTail.length > 0 ? `\n${outputTail.join("\n")}` : "";
      reject(new Error(`NeoForge ${neoForgeVersion} installer exited with code ${code}.${detail}`));
    });
  });
}

async function copyGeneratedLibraries(minecraftRoot: string): Promise<void> {
  const source = path.join(minecraftRoot, "libraries");
  try {
    await fs.promises.access(source);
  } catch (error) {
    if (isNodeError(error) && error.code === "ENOENT") {
      throw new Error("NeoForge installer did not create a libraries directory.");
    }
    throw error;
  }

  await fs.promises.mkdir(DIR_LIBS, { recursive: true });
  await fs.promises.cp(source, DIR_LIBS, { force: true, recursive: true });
}

function minecraftVersionFromNeoForgeVersion(versionString: string): string {
  const split = versionString.split(".");
  const major = Number.parseInt(split[0] ?? "", 10);
  if (major >= 26) {
    let minecraftVersion = `${split[0]}.${split[1]}`;
    if (split[2] !== "0") {
      minecraftVersion += `.${split[2]}`;
    }

    const splitBySnapshotIdentifier = versionString.split("+");
    if (splitBySnapshotIdentifier.length === 2) {
      minecraftVersion += `-${splitBySnapshotIdentifier[1]}`;
    }
    return minecraftVersion;
  }

  return `1.${split.slice(0, 2).join(".")}`;
}

function classifyNeoForgeVersion(version: string): string {
  return version.includes("-") ? NON_STABLE : STABLE;
}

function assertSafeNeoForgeVersion(version: string): void {
  if (!/^[A-Za-z0-9.+_-]+$/.test(version)) {
    throw new Error(`Invalid NeoForge version: ${version}`);
  }
}

function isNodeError(error: unknown): error is NodeJS.ErrnoException {
  return error instanceof Error && "code" in error;
}
