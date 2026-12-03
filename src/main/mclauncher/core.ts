import { spawn } from "node:child_process";
import fs from "node:fs";
import path, { join as pjoin } from "node:path";

import AdmZip from "adm-zip";
import { format } from "date-fns";

import { downloadFile, fetchJson } from "../utils/common.js";
import { get_accounts, useAccount } from "./auth.js";
import {
  ensureManagedJavaRuntime,
  getManifestJavaRequirement,
  type LauncherProgress,
} from "./java-runtime.js";
import { ensureNeoForgeClientInstall } from "./neoforge.js";
import { evaluateManifest } from "./rules.js";
import { getEffectiveInstanceSettings, type EffectiveInstanceSettings } from "./settings.js";

const DIR_MC = pjoin(process.cwd(), ".minecraft");
const DIR_INSTS = pjoin(DIR_MC, "versions");
const DIR_LIBS = pjoin(DIR_MC, "libraries");
const DIR_ASSETS = pjoin(DIR_MC, "assets");
const DIR_ASSETS_INDEX = pjoin(DIR_ASSETS, "indexes");
const DIR_ASSETS_OBJS = pjoin(DIR_ASSETS, "objects");
const FABRICS_MODLOADER = "Fabrics";
const NEOFORGE_MODLOADER = "NeoForge";

type VersionManifestVersion = {
  readonly id: string;
  readonly type: string;
  readonly url: string;
};

type FabricLoaderVersion = {
  readonly loader: {
    readonly version: string;
    readonly stable: boolean;
  };
};

type SelectionOptions = {
  readonly candidates: Array<{ readonly id: string; readonly type: string }>;
  readonly filter_options: readonly string[];
  readonly initial_filter_options: readonly string[];
};

type MinecraftManifest = Record<string, any> & {
  id?: string;
  inheritsFrom?: string;
  type?: string;
  assetIndex?: {
    readonly id?: string;
    readonly url: string;
  };
  downloads?: {
    readonly client?: { readonly sha1?: string; readonly size?: number; readonly url: string };
    readonly server?: { readonly sha1?: string; readonly size?: number; readonly url: string };
  };
  libraries?: Array<Record<string, any>>;
  arguments?: {
    readonly game?: Array<string | readonly string[]>;
    readonly jvm?: Array<string | readonly string[]>;
  };
  javaVersion?: {
    readonly component?: string;
    readonly majorVersion?: number;
  };
  mainClass?: string;
};

export type ListFabricsArg = {
  readonly vanilla: string;
};

export type CreateInstanceArg = {
  readonly inst_name: string;
  readonly version: readonly [string, string | null, string | null];
};

export type LaunchInstanceArg = {
  readonly inst_name: string;
  readonly selected_account?: string | null;
};

export type DownloadProgress = LauncherProgress;

type ProgressCallback = (message: DownloadProgress) => void;
type DownloadExpected = {
  readonly sha1?: string;
  readonly size?: number;
};

/**
 * @ipcApi
 * @parallel true
 */
export async function list_instance(): Promise<string[]> {
  await fs.promises.mkdir(DIR_INSTS, { recursive: true });
  return (await fs.promises.readdir(DIR_INSTS, { withFileTypes: true }))
    .filter((item) => item.isDirectory())
    .map((item) => item.name);
}

/**
 * @ipcApi
 * @parallel true
 */
export async function list_vanilla(): Promise<SelectionOptions> {
  const response = await listVanillaRaw();
  return {
    candidates: response.map((version) => ({ id: version.id, type: version.type })),
    filter_options: [...new Set(response.map((version) => version.type))],
    initial_filter_options: ["release"],
  };
}

/**
 * @ipcApi
 * @parallel true
 */
export async function list_fabrics({ vanilla }: ListFabricsArg): Promise<SelectionOptions> {
  const response = await listFabricsRaw(vanilla);
  const stable = "stable";
  const nonStable = "non-stable";
  return {
    candidates: response.map((version) => ({
      id: version.loader.version,
      type: version.loader.stable ? stable : nonStable,
    })),
    filter_options: [stable, nonStable],
    initial_filter_options: [stable],
  };
}

/**
 * @ipcApi
 * @parallel false
 */
export async function create_instance(
  { inst_name: instName, version: [vanilla, modloaderType, modloaderVersion] }: CreateInstanceArg,
  onProgress: ProgressCallback,
  abortSignal: AbortSignal,
): Promise<void> {
  abortSignal.throwIfAborted();

  if (instName === "") {
    throw new Error("Instance name could not be empty.");
  }
  if ((await list_instance()).includes(instName)) {
    throw new Error("Instance already exists.");
  }

  const { manifest, patches } = await composeManifest(
    vanilla,
    modloaderType,
    modloaderVersion,
    onProgress,
    abortSignal,
  );
  manifest.id = instName;

  const currentInstanceDir = pjoin(DIR_INSTS, instName);
  try {
    await fs.promises.mkdir(currentInstanceDir, { recursive: true });
    await fs.promises.writeFile(pjoin(currentInstanceDir, "manifest.json"), JSON.stringify(manifest));
    await fs.promises.writeFile(pjoin(currentInstanceDir, "manifest_patches.json"), JSON.stringify(patches));

    onProgress(["stage", { key: "java" }]);
    await ensureManagedJavaRuntime(getManifestJavaRequirement(evaluateManifest(manifest)), onProgress, abortSignal);

    onProgress(["stage", { key: "resources" }]);
    await downloadResources(instName, onProgress, abortSignal);
  } catch (error) {
    await fs.promises.rm(currentInstanceDir, { force: true, recursive: true });
    throw error;
  }
}

/**
 * @ipcApi
 * @parallel true
 */
export async function launch_instance({
  inst_name: instName,
  selected_account: selectedAccount,
}: LaunchInstanceArg, onProgress: ProgressCallback, abortSignal: AbortSignal): Promise<void> {
  abortSignal.throwIfAborted();

  const effectiveSettings = await getEffectiveInstanceSettings(instName);
  const account = await useAccount(
    selectedAccount !== undefined
      ? selectedAccount
      : effectiveSettings.selectedAccountId ?? Object.keys(await get_accounts())[0] ?? null,
  );
  const currentInstanceDir = pjoin(DIR_INSTS, instName);
  const manifestPath = pjoin(currentInstanceDir, "manifest.json");
  const storedManifest = JSON.parse(await fs.promises.readFile(manifestPath, "utf8")) as MinecraftManifest;
  if (isNeoForgeManifest(storedManifest)) {
    stripNeoForgeVanillaDownloads(storedManifest);
    await fs.promises.writeFile(manifestPath, JSON.stringify(storedManifest));
  }
  const manifest = evaluateManifest(storedManifest);
  if (isNeoForgeManifest(manifest)) {
    stripNeoForgeVanillaDownloads(manifest);
  }
  await fs.promises.writeFile(
    pjoin(currentInstanceDir, "manifest_evaluated.json"),
    JSON.stringify(manifest),
  );

  let javaExecutablePath = effectiveSettings.javaPath;
  if (!javaExecutablePath) {
    onProgress(["stage", { key: "java" }]);
    const javaRuntime = await ensureManagedJavaRuntime(
      getManifestJavaRequirement(manifest),
      onProgress,
      abortSignal,
    );
    abortSignal.throwIfAborted();
    javaExecutablePath = javaRuntime.executablePath;
  }

  const nativeDir = pjoin(currentInstanceDir, "natives");
  await unpackNatives(manifest, nativeDir);

  const isNeoForge = isNeoForgeManifest(manifest);
  const classpathEntries = buildClasspath(deduplicateLibraries(manifest.libraries ?? []));
  if (isNeoForge) {
    await removeInstanceClientJars(currentInstanceDir, manifest.id ?? instName);
  } else {
    classpathEntries.push(await ensureClientJar(currentInstanceDir, manifest.id ?? instName));
  }
  const assetIndexName = manifest.assetIndex?.id ?? "legacy";
  await ensureAssetIndex(instName, assetIndexName);
  const classpath = classpathEntries.join(classpathSeparator());

  const jvmArgs = applyMemorySettings(normalizeArgs(manifest.arguments?.jvm ?? []), effectiveSettings);
  const gameArgs = normalizeArgs(manifest.arguments?.game ?? []);

  const replacePlaceholders = (arg: string): string => {
    let result = arg;
    const replacements: Record<string, string> = {
      "${natives_directory}": nativeDir,
      "${launcher_name}": "NMCL",
      "${launcher_version}": "0.1",
      "${classpath}": classpath,
      "${classpath_separator}": classpathSeparator(),
      "${library_directory}": DIR_LIBS,
      "${assets_root}": DIR_ASSETS,
      "${assets_index_name}": assetIndexName,
      "${auth_xuid}": "0",
      "${clientid}": "0",
      "${user_type}": "mojang",
      "${version_name}": manifest.id ?? "unknown",
      "${version_type}": manifest.type ?? "release",
      "${game_directory}": currentInstanceDir,
      "${resolution_width}": "854",
      "${resolution_height}": "480",
    };

    for (const [placeholder, value] of Object.entries(replacements)) {
      result = result.replaceAll(placeholder, value);
    }

    if (account) {
      result = result
        .replaceAll("${auth_uuid}", account.uuid)
        .replaceAll("${auth_access_token}", account.access_token)
        .replaceAll("${auth_player_name}", account.username);
    } else {
      result = result
        .replaceAll("${auth_uuid}", "00000000-0000-0000-0000-000000000000")
        .replaceAll("${auth_access_token}", "0")
        .replaceAll("${auth_player_name}", "player");
    }

    return result;
  };

  const finalArgs = [
    ...jvmArgs.map(replacePlaceholders),
    manifest.mainClass ?? "net.minecraft.client.main.Main",
    ...gameArgs.map(replacePlaceholders),
  ];

  await fs.promises.writeFile(pjoin(currentInstanceDir, "launch_args.json"), JSON.stringify(finalArgs));
  await fs.promises.writeFile(
    pjoin(currentInstanceDir, "launch_command.json"),
    JSON.stringify({ java: javaExecutablePath, args: finalArgs }, null, 2),
  );
  onProgress(["stage", { key: "launch" }]);
  await spawnJava(javaExecutablePath, currentInstanceDir, finalArgs);
}

async function listVanillaRaw(): Promise<VersionManifestVersion[]> {
  const response = await fetchJson<{ readonly versions: VersionManifestVersion[] }>(
    "https://piston-meta.mojang.com/mc/game/version_manifest_v2.json",
  );
  return response.versions;
}

async function listFabricsRaw(vanilla: string): Promise<FabricLoaderVersion[]> {
  return fetchJson<FabricLoaderVersion[]>(`https://meta.fabricmc.net/v2/versions/loader/${vanilla}`);
}

async function fetchManifestVanilla(vanilla: string): Promise<MinecraftManifest> {
  const versions = await listVanillaRaw();
  const version = versions.find((candidate) => candidate.id === vanilla);
  if (!version) {
    throw new Error("Invalid version");
  }
  return fetchJson<MinecraftManifest>(version.url);
}

async function fetchManifestFabrics(vanilla: string, fabrics: string): Promise<MinecraftManifest> {
  const manifest = await fetchJson<MinecraftManifest>(
    `https://meta.fabricmc.net/v2/versions/loader/${vanilla}/${fabrics}/profile/json`,
  );

  manifest.libraries = (manifest.libraries ?? []).map((library) => {
    if (!library.downloads && library.url && library.name) {
      const splitName = String(library.name).split(":");
      if (splitName.length === 3) {
        const [org, name, version] = splitName;
        const orgPath = org.replaceAll(".", "/");
        const artifactPath = `${orgPath}/${name}/${version}/${name}-${version}.jar`;
        const artifactUrl = `${library.url}${String(library.url).endsWith("/") ? "" : "/"}${artifactPath}`;
        library.downloads = { artifact: { path: artifactPath, url: artifactUrl } };
      }
    }

    if (!library.downloads?.artifact) {
      throw new Error(`Unrecognized manifest format. ${JSON.stringify(library)}`);
    }

    return library;
  });

  return manifest;
}

async function fetchManifest(
  vanillaVersion: string,
  modloaderType: string | null,
  modloaderVersion: string | null,
): Promise<MinecraftManifest> {
  if (vanillaVersion && modloaderType === FABRICS_MODLOADER && modloaderVersion) {
    return fetchManifestFabrics(vanillaVersion, modloaderVersion);
  }

  if (vanillaVersion && !modloaderType && !modloaderVersion) {
    return fetchManifestVanilla(vanillaVersion);
  }

  throw new Error(`Invalid version ${[vanillaVersion, modloaderType, modloaderVersion]}`);
}

async function composeManifest(
  vanillaVersion: string,
  modloaderType: string | null,
  modloaderVersion: string | null,
  onProgress: ProgressCallback,
  abortSignal: AbortSignal,
): Promise<{ readonly manifest: MinecraftManifest; readonly patches: readonly MinecraftManifest[] }> {
  const preloadedPatches = new Map<string, MinecraftManifest>();
  let firstPatch: MinecraftManifest;

  if (vanillaVersion && modloaderType === NEOFORGE_MODLOADER && modloaderVersion) {
    const vanillaManifest = await fetchManifestVanilla(vanillaVersion);
    preloadedPatches.set(vanillaVersion, vanillaManifest);
    firstPatch = await ensureNeoForgeClientInstall(
      {
        minecraftVersion: vanillaVersion,
        neoForgeVersion: modloaderVersion,
        vanillaManifest,
      },
      onProgress,
      abortSignal,
    );
  } else {
    firstPatch = await fetchManifest(vanillaVersion, modloaderType, modloaderVersion);
  }

  const patches = [firstPatch];
  for (let inheritsFrom = patches[0].inheritsFrom; inheritsFrom; ) {
    const current = preloadedPatches.get(inheritsFrom) ?? await fetchManifest(inheritsFrom, null, null);
    patches.push(current);
    inheritsFrom = current.inheritsFrom;
  }

  let manifest: MinecraftManifest = {};
  for (let index = patches.length - 1; index >= 0; index -= 1) {
    manifest = deepMerge(manifest, patches[index]);
  }

  if (modloaderType === NEOFORGE_MODLOADER) {
    stripNeoForgeVanillaDownloads(manifest);
    manifest.nmcl = deepMerge(
      isPlainObject(manifest.nmcl) ? manifest.nmcl : {},
      {
        modloader: {
          type: NEOFORGE_MODLOADER,
          version: modloaderVersion,
          vanilla: vanillaVersion,
        },
      },
    );
  } else if (modloaderType === FABRICS_MODLOADER) {
    manifest.nmcl = deepMerge(
      isPlainObject(manifest.nmcl) ? manifest.nmcl : {},
      {
        modloader: {
          type: FABRICS_MODLOADER,
          version: modloaderVersion,
          vanilla: vanillaVersion,
        },
      },
    );
  }

  return { manifest, patches };
}

async function downloadResources(
  instName: string,
  onProgress: ProgressCallback,
  abortSignal: AbortSignal,
): Promise<void> {
  const instanceDir = pjoin(DIR_INSTS, instName);
  const manifest = evaluateManifest(
    JSON.parse(await fs.promises.readFile(pjoin(instanceDir, "manifest.json"), "utf8")) as MinecraftManifest,
  );

  let itemCountTotal = 0;
  let itemCountFinished = 0;
  let updateLastTime = 0;

  const update = () => {
    const now = performance.now();
    if (itemCountFinished === itemCountTotal || now - updateLastTime > 20) {
      updateLastTime = now;
      onProgress(["counts", [itemCountFinished, itemCountTotal]]);
    }
  };

  const downloadFileTracked = async (
    url: string,
    filePath: string,
    expected: DownloadExpected = {},
  ) => {
    abortSignal.throwIfAborted();
    itemCountTotal += 1;
    update();
    await downloadFile(url, filePath, compactDownloadExpected(expected), abortSignal);
    itemCountFinished += 1;
    update();
  };

  const assetIndexUrl = manifest.assetIndex?.url;
  const assetIndexName = manifest.assetIndex?.id ?? instName;
  const clientDownload = manifest.downloads?.client;
  const shouldDownloadClientJar = !isNeoForgeManifest(manifest);
  if (!assetIndexUrl) {
    throw new Error("Manifest is missing required asset index.");
  }
  if (shouldDownloadClientJar && !clientDownload?.url) {
    throw new Error("Manifest is missing required client download.");
  }

  const downloads: Promise<unknown>[] = [
    (async () => {
      const resourceIndexPath = getResourceIndexPath(assetIndexName);
      await downloadFileTracked(assetIndexUrl, resourceIndexPath);

      const assetIndex = JSON.parse(
        await fs.promises.readFile(resourceIndexPath, "utf8"),
      ) as {
        readonly objects: Record<string, { readonly hash: string; readonly size: number }>;
      };
      const baseUrl = "https://resources.download.minecraft.net";
      await Promise.all(
        Object.values(assetIndex.objects).map(async ({ hash: sha1, size }) => {
          const sha1First2 = sha1.substring(0, 2);
          const url = `${baseUrl}/${sha1First2}/${sha1}`;
          const filePath = pjoin(DIR_ASSETS_OBJS, sha1First2, sha1);
          await downloadFileTracked(url, filePath, { sha1, size });
        }),
      );
    })(),
    Promise.all(
      (manifest.libraries ?? []).map(async (library) => {
        const artifact = library.downloads?.artifact;
        if (!artifact?.url || !artifact?.path) {
          throw new Error(`Library is missing an artifact download: ${JSON.stringify(library)}`);
        }
        await downloadFileTracked(
          artifact.url as string,
          pjoin(DIR_LIBS, artifact.path as string),
          {
            sha1: artifact.sha1 as string | undefined,
            size: artifact.size as number | undefined,
          },
        );
      }),
    ),
  ];

  if (shouldDownloadClientJar && clientDownload) {
    downloads.push(downloadFileTracked(clientDownload.url, getClientJarPath(instanceDir, instName), {
      sha1: clientDownload.sha1,
      size: clientDownload.size,
    }));
  } else {
    downloads.push(removeInstanceClientJars(instanceDir, instName));
  }

  await Promise.all(downloads);
}

function getResourceIndexPath(instName: string): string {
  return pjoin(DIR_ASSETS_INDEX, `${instName}.json`);
}

function getClientJarPath(instanceDir: string, versionName: string): string {
  return pjoin(instanceDir, `${versionName}.jar`);
}

async function ensureClientJar(instanceDir: string, versionName: string): Promise<string> {
  const clientJar = getClientJarPath(instanceDir, versionName);
  if (await isFile(clientJar)) {
    return clientJar;
  }

  const legacyClientJar = pjoin(instanceDir, "client.jar");
  if (clientJar !== legacyClientJar && await isFile(legacyClientJar)) {
    await fs.promises.copyFile(legacyClientJar, clientJar);
    return clientJar;
  }

  return clientJar;
}

async function removeInstanceClientJars(instanceDir: string, versionName: string): Promise<void> {
  await Promise.all(
    [...new Set([pjoin(instanceDir, "client.jar"), getClientJarPath(instanceDir, versionName)])]
      .map((filePath) => fs.promises.rm(filePath, { force: true })),
  );
}

async function ensureAssetIndex(instName: string, assetIndexName: string): Promise<void> {
  const assetIndexPath = getResourceIndexPath(assetIndexName);
  if (await isFile(assetIndexPath)) {
    return;
  }

  const legacyAssetIndexPath = getResourceIndexPath(instName);
  if (assetIndexPath !== legacyAssetIndexPath && await isFile(legacyAssetIndexPath)) {
    await fs.promises.copyFile(legacyAssetIndexPath, assetIndexPath);
  }
}

function compactDownloadExpected(expected: DownloadExpected): DownloadExpected {
  const result: { sha1?: string; size?: number } = {};
  if (typeof expected.sha1 === "string") {
    result.sha1 = expected.sha1;
  }
  if (typeof expected.size === "number") {
    result.size = expected.size;
  }
  return result;
}

function buildClasspath(libraries: readonly Record<string, any>[]): string[] {
  return libraries
    .filter((library) => library.name)
    .map(resolveLibraryPath);
}

function isNeoForgeManifest(manifest: MinecraftManifest): boolean {
  const metadata = manifest.nmcl;
  if (
    isPlainObject(metadata) &&
    isPlainObject(metadata.modloader) &&
    metadata.modloader.type === NEOFORGE_MODLOADER
  ) {
    return true;
  }

  const gameArgs = flattenManifestArguments(manifest.arguments?.game);
  return gameArgs.includes("--fml.neoForgeVersion") || gameArgs.includes("forgeclient");
}

function stripNeoForgeVanillaDownloads(manifest: MinecraftManifest): void {
  if (!isPlainObject(manifest.downloads)) {
    return;
  }

  const downloads: Record<string, any> = { ...manifest.downloads };
  delete downloads.client;
  delete downloads.client_mappings;
  delete downloads.server;
  delete downloads.server_mappings;
  if (Object.keys(downloads).length === 0) {
    delete manifest.downloads;
    return;
  }

  manifest.downloads = downloads;
}

function flattenManifestArguments(value: unknown): string[] {
  if (typeof value === "string") {
    return [value];
  }
  if (Array.isArray(value)) {
    return value.flatMap((item) => flattenManifestArguments(item));
  }
  if (isPlainObject(value) && "value" in value) {
    return flattenManifestArguments(value.value);
  }
  return [];
}

async function unpackNatives(manifest: MinecraftManifest, nativeDir: string): Promise<void> {
  const nativePlatform = nativePlatformInfo();
  if (!nativePlatform) {
    return;
  }

  await fs.promises.mkdir(nativeDir, { recursive: true });

  for (const library of manifest.libraries ?? []) {
    const splitName = String(library.name ?? "").split(":");
    if (splitName.length !== 4 || splitName[3] !== nativePlatform.classifier) {
      continue;
    }

    const nativeJarBuffer = await fs.promises.readFile(pjoin(DIR_LIBS, library.downloads.artifact.path));
    const zip = new AdmZip(nativeJarBuffer);
    for (const entry of zip.getEntries()) {
      if (entry.entryName.endsWith(nativePlatform.extension) || entry.entryName.endsWith(".so")) {
        await fs.promises.writeFile(pjoin(nativeDir, path.basename(entry.entryName)), entry.getData());
      }
    }
  }
}

function nativePlatformInfo(): { readonly classifier: string; readonly extension: string } | null {
  if (process.platform === "win32") {
    return { classifier: "natives-windows", extension: ".dll" };
  }
  if (process.platform === "darwin") {
    return { classifier: "natives-macos", extension: ".dylib" };
  }
  if (process.platform === "linux") {
    return { classifier: "natives-linux", extension: ".so" };
  }
  return null;
}

function normalizeArgs(args: readonly (string | readonly string[])[]): string[] {
  return args.flatMap((arg) => {
    if (Array.isArray(arg)) {
      return [...arg];
    }
    return [arg];
  });
}

function applyMemorySettings(
  jvmArgs: readonly string[],
  settings: EffectiveInstanceSettings,
): string[] {
  let result = [...jvmArgs];

  if (settings.minMemoryMb !== null) {
    result = result.filter((arg) => !isMinMemoryArg(arg));
    result.push(`-Xms${settings.minMemoryMb}M`);
  }

  if (settings.maxMemoryMb !== null) {
    result = result.filter((arg) => !isMaxMemoryArg(arg));
    result.push(`-Xmx${settings.maxMemoryMb}M`);
  }

  return result;
}

function isMinMemoryArg(arg: string): boolean {
  return /^-Xms/i.test(arg);
}

function isMaxMemoryArg(arg: string): boolean {
  return /^-Xmx/i.test(arg);
}

function deduplicateLibraries(libraries: readonly Record<string, any>[]): Record<string, any>[] {
  const map = new Map<string, Record<string, any>>();
  for (const library of libraries) {
    map.set(libraryIdentity(library), library);
  }
  return [...map.values()];
}

function resolveLibraryPath(library: Record<string, any>): string {
  const artifactPath = library.downloads?.artifact?.path;
  if (typeof artifactPath === "string") {
    return pjoin(DIR_LIBS, artifactPath);
  }

  const [group, name, version, classifier] = String(library.name).split(":");
  const jarName = `${name}-${version}${classifier ? `-${classifier}` : ""}.jar`;
  const groupPath = group.replace(/\./g, "/");
  return pjoin(DIR_LIBS, groupPath, name, version, jarName);
}

function libraryIdentity(library: Record<string, any>): string {
  const artifactPath = library.downloads?.artifact?.path;
  return typeof artifactPath === "string" ? artifactPath : String(library.name);
}

function classpathSeparator(): string {
  return process.platform === "win32" ? ";" : ":";
}

async function isFile(filePath: string): Promise<boolean> {
  try {
    return (await fs.promises.stat(filePath)).isFile();
  } catch (error) {
    if (isNodeError(error) && error.code === "ENOENT") {
      return false;
    }
    throw error;
  }
}

async function spawnJava(
  javaExecutablePath: string,
  currentInstanceDir: string,
  finalArgs: readonly string[],
): Promise<void> {
  const javaProcess = spawn(javaExecutablePath, [...finalArgs], {
    cwd: currentInstanceDir,
    stdio: ["pipe", "pipe", "pipe"],
  });

  const logs: Array<Record<string, unknown>> = [];
  javaProcess.stdout.on("data", (data: Buffer) => {
    logs.push({
      timestamp: new Date().toISOString(),
      type: "stdout",
      message: data.toString(),
    });
  });

  javaProcess.stderr.on("data", (data: Buffer) => {
    logs.push({
      timestamp: new Date().toISOString(),
      type: "stderr",
      message: data.toString(),
    });
  });

  const timestamp = format(new Date(), "yyyy-MM-dd'T'HHmm");
  const logDir = pjoin(currentInstanceDir, "nmcllog");
  const logFile = pjoin(logDir, `${timestamp}.json`);
  await fs.promises.mkdir(logDir, { recursive: true });

  javaProcess.on("close", (code) => {
    logs.push({
      timestamp: new Date().toISOString(),
      type: "exit",
      code,
    });
    writeLaunchLog(logFile, logs);
  });

  javaProcess.on("error", (error) => {
    logs.push({
      timestamp: new Date().toISOString(),
      type: "error",
      message: error.message,
    });
    writeLaunchLog(logFile, logs);
  });
}

function writeLaunchLog(logFile: string, logs: readonly Record<string, unknown>[]): void {
  try {
    fs.writeFileSync(logFile, JSON.stringify(logs, null, 2));
  } catch (error) {
    console.error(`Failed to write log file: ${error instanceof Error ? error.message : String(error)}`);
  }
}

function isNodeError(error: unknown): error is NodeJS.ErrnoException {
  return error instanceof Error && "code" in error;
}

function isPlainObject(value: unknown): value is Record<string, any> {
  return value !== null && typeof value === "object" && !Array.isArray(value);
}

function deepMerge<T extends Record<string, any>>(base: T, over: T): T {
  const result: Record<string, any> = { ...base };

  for (const [key, overValue] of Object.entries(over)) {
    const baseValue = base[key];
    if (overValue === undefined || overValue === null) {
      continue;
    }

    if (Array.isArray(overValue) && Array.isArray(baseValue)) {
      result[key] = [...baseValue, ...overValue];
    } else if (isPlainObject(baseValue) && isPlainObject(overValue)) {
      result[key] = deepMerge(baseValue, overValue);
    } else {
      result[key] = overValue;
    }
  }

  return result as T;
}
