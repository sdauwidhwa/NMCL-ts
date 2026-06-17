import fs from "node:fs";
import path, { join as pjoin } from "node:path";

import { downloadFile, fetchJson } from "../utils/common.js";
import { evaluateManifest } from "./rules.js";

const DIR_MC = pjoin(process.cwd(), ".minecraft");
const DIR_INSTS = pjoin(DIR_MC, "versions");
const DIR_JAVA = pjoin(DIR_MC, "java");
const JAVA_RUNTIME_CATALOG_URL =
  "https://piston-meta.mojang.com/v1/products/java-runtime/2ec0cc96c44e5a76b9c8b7c39df7210883d12871/all.json";
const LEGACY_JAVA_COMPONENT = "jre-legacy";

export type ProgressStageKey = "java" | "resources" | "launch" | "javaRuntime" | "neoforgeInstaller" | "mods";

export type ProgressStageMessage = {
  readonly key: ProgressStageKey;
  readonly values?: Readonly<Record<string, string | number>>;
};

export type LauncherProgress =
  | readonly ["stage", ProgressStageMessage]
  | readonly ["counts", readonly [finished: number, total: number]];

export type JavaRequirement = {
  readonly component: string;
  readonly majorVersion: number;
  readonly fallback: boolean;
};

export type ManagedJavaRuntime = {
  readonly component: string;
  readonly majorVersion: number | null;
  readonly versionName: string | null;
  readonly platform: string;
  readonly installed: boolean;
  readonly directory: string;
  readonly executablePath: string;
  readonly manifestUrl: string;
};

export type EnsureJavaRuntimeArg = {
  readonly component: string;
  readonly majorVersion?: number | null;
};

export type DeleteJavaRuntimeArg = {
  readonly component: string;
};

export type GetInstanceJavaRequirementArg = {
  readonly inst_name: string;
};

type ManifestWithJava = Record<string, any> & {
  readonly javaVersion?: {
    readonly component?: unknown;
    readonly majorVersion?: unknown;
  };
};

type RuntimeCatalogEntry = {
  readonly manifest?: {
    readonly url: string;
    readonly sha1?: string;
    readonly size?: number;
  };
  readonly version?: {
    readonly name?: string;
    readonly released?: string;
  };
};

type RuntimeCatalog = Record<string, Record<string, readonly RuntimeCatalogEntry[] | undefined> | undefined>;

type RuntimeManifestDownload = {
  readonly sha1: string;
  readonly size: number;
  readonly url: string;
};

type RuntimeManifestFile = {
  readonly type: "directory" | "file" | "link";
  readonly downloads?: {
    readonly raw?: RuntimeManifestDownload;
  };
  readonly executable?: boolean;
  readonly target?: string;
};

type RuntimeManifest = {
  readonly files: Record<string, RuntimeManifestFile>;
};

const installLocks = new Map<string, Promise<ManagedJavaRuntime>>();

/**
 * @ipcApi
 * @parallel true
 */
export async function list_java_runtimes(): Promise<ManagedJavaRuntime[]> {
  const { entries, platform } = await getRuntimeEntriesForPlatform();
  const runtimes = await Promise.all(
    Object.entries(entries)
      .filter((entry): entry is [string, readonly RuntimeCatalogEntry[]] =>
        Boolean(entry[1]?.[0]?.manifest?.url),
      )
      .map(async ([component, list]) => runtimeInfo(platform, component, list[0])),
  );
  return runtimes.sort((left, right) => left.component.localeCompare(right.component));
}

/**
 * @ipcApi
 * @parallel true
 */
export async function ensure_java_runtime(
  { component, majorVersion }: EnsureJavaRuntimeArg,
  onProgress: (message: LauncherProgress) => void,
  abortSignal: AbortSignal,
): Promise<ManagedJavaRuntime> {
  return ensureManagedJavaRuntime({ component, majorVersion }, onProgress, abortSignal);
}

/**
 * @ipcApi
 * @parallel false
 */
export async function delete_java_runtime({ component }: DeleteJavaRuntimeArg): Promise<void> {
  assertSafeComponent(component);
  const platform = currentRuntimePlatform();
  const key = runtimeKey(platform, component);
  if (installLocks.has(key)) {
    throw new Error(`Java runtime "${component}" is currently being installed.`);
  }

  await fs.promises.rm(runtimeDirectory(platform, component), { force: true, recursive: true });
}

/**
 * @ipcApi
 * @parallel true
 */
export async function get_instance_java_requirement({
  inst_name: instName,
}: GetInstanceJavaRequirementArg): Promise<JavaRequirement> {
  const instanceDir = pjoin(DIR_INSTS, instName);
  const manifest = evaluateManifest(
    JSON.parse(await fs.promises.readFile(pjoin(instanceDir, "manifest.json"), "utf8")) as ManifestWithJava,
  );
  return getManifestJavaRequirement(manifest);
}

export function getManifestJavaRequirement(manifest: ManifestWithJava): JavaRequirement {
  const javaVersion = manifest.javaVersion;
  const component =
    typeof javaVersion?.component === "string" && javaVersion.component.length > 0
      ? javaVersion.component
      : LEGACY_JAVA_COMPONENT;
  const majorVersion =
    typeof javaVersion?.majorVersion === "number" && Number.isFinite(javaVersion.majorVersion)
      ? javaVersion.majorVersion
      : 8;

  return {
    component,
    majorVersion,
    fallback: component === LEGACY_JAVA_COMPONENT && javaVersion?.component !== LEGACY_JAVA_COMPONENT,
  };
}

export async function ensureManagedJavaRuntime(
  { component, majorVersion }: EnsureJavaRuntimeArg,
  onProgress: (message: LauncherProgress) => void,
  abortSignal: AbortSignal,
): Promise<ManagedJavaRuntime> {
  assertSafeComponent(component);
  abortSignal.throwIfAborted();

  const platform = currentRuntimePlatform();
  const key = runtimeKey(platform, component);
  const activeInstall = installLocks.get(key);
  if (activeInstall) {
    onProgress(["stage", { key: "javaRuntime", values: { component } }]);
    return activeInstall;
  }

  const installPromise = ensureManagedJavaRuntimeUnlocked(
    platform,
    { component, majorVersion },
    onProgress,
    abortSignal,
  ).finally(() => {
    installLocks.delete(key);
  });
  installLocks.set(key, installPromise);
  return installPromise;
}

async function ensureManagedJavaRuntimeUnlocked(
  platform: string,
  { component, majorVersion }: EnsureJavaRuntimeArg,
  onProgress: (message: LauncherProgress) => void,
  abortSignal: AbortSignal,
): Promise<ManagedJavaRuntime> {
  onProgress(["stage", { key: "javaRuntime", values: { component } }]);

  const entry = await getRuntimeEntry(platform, component);
  const manifest = await fetchJson<RuntimeManifest>(entry.manifest.url, { signal: abortSignal });
  const directory = runtimeDirectory(platform, component);
  await fs.promises.mkdir(directory, { recursive: true });

  const manifestEntries = Object.entries(manifest.files);
  const directoryEntries = manifestEntries.filter((entry) => entry[1].type === "directory");
  const fileEntries = manifestEntries.filter((entry) => entry[1].type === "file");
  const linkEntries = manifestEntries.filter((entry) => entry[1].type === "link");
  const total = fileEntries.length + linkEntries.length;
  let finished = 0;

  const update = () => {
    onProgress(["counts", [finished, total]]);
  };

  update();
  await Promise.all(
    directoryEntries.map(async ([relativePath]) => {
      await fs.promises.mkdir(resolveRuntimePath(directory, relativePath), { recursive: true });
    }),
  );
  await Promise.all(
    fileEntries.map(async ([relativePath, file]) => {
      abortSignal.throwIfAborted();
      const raw = file.downloads?.raw;
      if (!raw) {
        throw new Error(`Java runtime file is missing a raw download: ${relativePath}`);
      }

      const filePath = resolveRuntimePath(directory, relativePath);
      await downloadFile(raw.url, filePath, { sha1: raw.sha1, size: raw.size }, abortSignal);
      if (file.executable && process.platform !== "win32") {
        await fs.promises.chmod(filePath, 0o755);
      }

      finished += 1;
      update();
    }),
  );

  for (const [relativePath, file] of linkEntries) {
    abortSignal.throwIfAborted();
    await createRuntimeLink(directory, relativePath, file);
    finished += 1;
    update();
  }

  return runtimeInfo(platform, component, entry, majorVersion ?? null);
}

async function getRuntimeEntriesForPlatform(): Promise<{
  readonly entries: Record<string, readonly RuntimeCatalogEntry[] | undefined>;
  readonly platform: string;
}> {
  const platform = currentRuntimePlatform();
  const catalog = await fetchJson<RuntimeCatalog>(JAVA_RUNTIME_CATALOG_URL);
  const entries = catalog[platform];
  if (!entries) {
    throw new Error(`Mojang Java runtimes are not available for platform "${platform}".`);
  }
  return { entries, platform };
}

async function getRuntimeEntry(platform: string, component: string): Promise<RuntimeCatalogEntry & {
  readonly manifest: NonNullable<RuntimeCatalogEntry["manifest"]>;
}> {
  const catalog = await fetchJson<RuntimeCatalog>(JAVA_RUNTIME_CATALOG_URL);
  const entry = catalog[platform]?.[component]?.[0];
  if (!entry?.manifest?.url) {
    throw new Error(`Mojang Java runtime "${component}" is not available for platform "${platform}".`);
  }
  return entry as RuntimeCatalogEntry & {
    readonly manifest: NonNullable<RuntimeCatalogEntry["manifest"]>;
  };
}

async function runtimeInfo(
  platform: string,
  component: string,
  entry: RuntimeCatalogEntry,
  requestedMajorVersion: number | null = null,
): Promise<ManagedJavaRuntime> {
  if (!entry.manifest?.url) {
    throw new Error(`Java runtime "${component}" is missing manifest metadata.`);
  }

  const directory = runtimeDirectory(platform, component);
  const executablePath = javaExecutablePath(directory);
  return {
    component,
    majorVersion: requestedMajorVersion ?? inferMajorVersion(entry.version?.name),
    versionName: entry.version?.name ?? null,
    platform,
    installed: await isFile(executablePath),
    directory,
    executablePath,
    manifestUrl: entry.manifest.url,
  };
}

async function createRuntimeLink(
  runtimeDir: string,
  relativePath: string,
  file: RuntimeManifestFile,
): Promise<void> {
  if (!file.target) {
    throw new Error(`Java runtime link is missing a target: ${relativePath}`);
  }

  const linkPath = resolveRuntimePath(runtimeDir, relativePath);
  const targetPath = resolveRuntimeLinkTarget(runtimeDir, relativePath, file.target);
  await fs.promises.mkdir(path.dirname(linkPath), { recursive: true });
  await removeForReplacement(linkPath);

  try {
    await fs.promises.symlink(file.target, linkPath);
  } catch (error) {
    if (!(await isFile(targetPath))) {
      throw error;
    }
    await fs.promises.copyFile(targetPath, linkPath);
  }
}

async function removeForReplacement(filePath: string): Promise<void> {
  try {
    const stats = await fs.promises.lstat(filePath);
    if (stats.isDirectory() && !stats.isSymbolicLink()) {
      await fs.promises.rm(filePath, { recursive: true, force: true });
      return;
    }
    await fs.promises.unlink(filePath);
  } catch (error) {
    if (!isNodeError(error) || error.code !== "ENOENT") {
      throw error;
    }
  }
}

function currentRuntimePlatform(): string {
  if (process.platform === "linux" && process.arch === "ia32") {
    return "linux-i386";
  }
  if (process.platform === "linux" && process.arch === "x64") {
    return "linux";
  }
  if (process.platform === "win32" && process.arch === "x64") {
    return "windows-x64";
  }
  if (process.platform === "win32" && process.arch === "ia32") {
    return "windows-x86";
  }
  if (process.platform === "win32" && process.arch === "arm64") {
    return "windows-arm64";
  }
  if (process.platform === "darwin" && process.arch === "arm64") {
    return "mac-os-arm64";
  }
  if (process.platform === "darwin") {
    return "mac-os";
  }
  throw new Error(`Unsupported Java runtime platform: ${process.platform}/${process.arch}`);
}

function runtimeDirectory(platform: string, component: string): string {
  return pjoin(DIR_JAVA, platform, component);
}

function javaExecutablePath(runtimeDir: string): string {
  return pjoin(runtimeDir, "bin", process.platform === "win32" ? "java.exe" : "java");
}

function runtimeKey(platform: string, component: string): string {
  return `${platform}:${component}`;
}

function inferMajorVersion(versionName: string | undefined): number | null {
  if (!versionName) {
    return null;
  }
  const majorVersion = Number.parseInt(versionName, 10);
  return Number.isFinite(majorVersion) ? majorVersion : null;
}

function resolveRuntimePath(runtimeDir: string, relativePath: string): string {
  const resolvedRoot = path.resolve(runtimeDir);
  const resolvedPath = path.resolve(runtimeDir, relativePath);
  if (resolvedPath !== resolvedRoot && !resolvedPath.startsWith(`${resolvedRoot}${path.sep}`)) {
    throw new Error(`Java runtime path escapes runtime directory: ${relativePath}`);
  }
  return resolvedPath;
}

function resolveRuntimeLinkTarget(runtimeDir: string, relativePath: string, target: string): string {
  const linkParent = path.dirname(resolveRuntimePath(runtimeDir, relativePath));
  const resolvedRoot = path.resolve(runtimeDir);
  const resolvedTarget = path.resolve(linkParent, target);
  if (resolvedTarget !== resolvedRoot && !resolvedTarget.startsWith(`${resolvedRoot}${path.sep}`)) {
    throw new Error(`Java runtime link escapes runtime directory: ${relativePath} -> ${target}`);
  }
  return resolvedTarget;
}

function assertSafeComponent(component: string): void {
  if (!/^[A-Za-z0-9._-]+$/.test(component)) {
    throw new Error(`Invalid Java runtime component: ${component}`);
  }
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

function isNodeError(error: unknown): error is NodeJS.ErrnoException {
  return error instanceof Error && "code" in error;
}
