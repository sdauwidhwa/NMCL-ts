import fs from "node:fs";
import path, { join as pjoin } from "node:path";

import {
  downloadFile,
  fetchJson,
  getFileHash,
  ObjectFileMapper,
} from "../utils/common.js";
import type { LauncherProgress } from "./java-runtime.js";
import { getLauncherSettings } from "./settings.js";

const DIR_MC = pjoin(process.cwd(), ".minecraft");
const DIR_INSTS = pjoin(DIR_MC, "versions");
const DIR_MODS = pjoin(DIR_MC, "nmcl-mods");
const DIR_MOD_FILES = pjoin(DIR_MODS, "files");
const PATH_MOD_INDEX = pjoin(DIR_MODS, "index.json");
const MOD_INDEX_VERSION = 1;
const MODRINTH_API_BASE = "https://api.modrinth.com/v2";
const CURSEFORGE_API_BASE = "https://api.curseforge.com";
const CURSEFORGE_MINECRAFT_GAME_ID = "432";
const CURSEFORGE_MOD_CLASS_ID = "6";

export type ModSource = "modrinth" | "curseforge";
export type ModLoaderId = "minecraft" | "fabric" | "forge" | "neoforge" | "quilt";
export type StoredModState = "manual" | "tracked";

export type InstanceModTarget = {
  readonly minecraftVersion: string;
  readonly loader: ModLoaderId;
};

export type StoredModBase = {
  readonly id: string;
  readonly state: StoredModState;
  readonly name: string;
  readonly filename: string;
  readonly sha1: string;
  readonly size: number;
  readonly loaders: readonly ModLoaderId[];
  readonly minecraftVersions: readonly string[];
  readonly createdAt: string;
  readonly updatedAt: string;
};

export type ManualStoredMod = StoredModBase & {
  readonly state: "manual";
};

export type TrackedDependency = {
  readonly source: ModSource;
  readonly projectId: string;
  readonly versionId: string | null;
  readonly dependencyType: "required" | "optional" | "incompatible" | "embedded";
};

export type TrackedStoredMod = StoredModBase & {
  readonly state: "tracked";
  readonly source: ModSource;
  readonly projectId: string;
  readonly projectSlug: string | null;
  readonly versionId: string;
  readonly versionNumber: string;
  readonly fileId: string | null;
  readonly sourceUrl: string | null;
  readonly downloadUrl: string;
  readonly dependencies: readonly TrackedDependency[];
};

export type StoredMod = ManualStoredMod | TrackedStoredMod;

export type ModSearchResult = {
  readonly source: ModSource;
  readonly projectId: string;
  readonly slug: string | null;
  readonly title: string;
  readonly description: string;
  readonly author: string | null;
  readonly iconUrl: string | null;
  readonly downloads: number;
};

export type ModInstallPlanItem = {
  readonly id: string;
  readonly source: ModSource;
  readonly projectId: string;
  readonly projectSlug: string | null;
  readonly projectTitle: string;
  readonly versionId: string;
  readonly versionNumber: string;
  readonly fileId: string | null;
  readonly fileName: string;
  readonly sha1: string;
  readonly size: number;
  readonly downloadUrl: string;
  readonly sourceUrl: string | null;
  readonly loaders: readonly ModLoaderId[];
  readonly minecraftVersions: readonly string[];
  readonly dependencies: readonly TrackedDependency[];
  readonly requiredBy: readonly string[];
  readonly installed: boolean;
};

export type ModInstallPlan = {
  readonly instName: string;
  readonly source: ModSource;
  readonly projectId: string;
  readonly target: InstanceModTarget;
  readonly items: readonly ModInstallPlanItem[];
  readonly errors: readonly string[];
};

export type InstanceModEntry = {
  readonly mod: StoredMod;
  readonly enabled: boolean;
  readonly installedFilename: string | null;
  readonly compatible: boolean;
};

export type UntrackedInstanceMod = {
  readonly fileName: string;
  readonly sha1: string;
  readonly size: number;
  readonly knownGlobalModIds: readonly string[];
  readonly conflict: boolean;
};

export type InstanceModsView = {
  readonly target: InstanceModTarget;
  readonly dependencyInstallMode: "preview" | "auto";
  readonly curseForgeReady: boolean;
  readonly selected: readonly InstanceModEntry[];
  readonly compatibleManual: readonly InstanceModEntry[];
  readonly compatibleTracked: readonly InstanceModEntry[];
  readonly untracked: readonly UntrackedInstanceMod[];
};

export type GetInstanceModsArg = {
  readonly inst_name: string;
};

export type SearchModProjectsArg = GetInstanceModsArg & {
  readonly source: ModSource;
  readonly query: string;
  readonly offset?: number;
};

export type ResolveModInstallArg = GetInstanceModsArg & {
  readonly source: ModSource;
  readonly project_id: string;
};

export type InstallModPlanArg = {
  readonly plan: ModInstallPlan;
};

export type ManualModMetadata = {
  readonly name: string;
  readonly loaders: readonly ModLoaderId[];
  readonly minecraftVersions: readonly string[];
};

export type ImportUntrackedModArg = GetInstanceModsArg & {
  readonly file_name: string;
  readonly metadata: ManualModMetadata;
};

export type SetInstanceModEnabledArg = GetInstanceModsArg & {
  readonly mod_id: string;
  readonly enabled: boolean;
};

type ModIndexFile = {
  readonly version: typeof MOD_INDEX_VERSION;
  readonly mods: Record<string, StoredMod>;
  readonly instances: Record<string, StoredInstanceMods>;
};

type StoredInstanceMods = {
  readonly mods: Record<string, StoredInstanceModSelection>;
  readonly managedFiles: Record<string, StoredManagedFile>;
};

type StoredInstanceModSelection = {
  readonly enabled: boolean;
  readonly filename: string;
  readonly sha1: string;
};

type StoredManagedFile = {
  readonly modId: string;
  readonly sha1: string;
};

type ProgressCallback = (message: LauncherProgress) => void;

type ProviderResolvedMod = Omit<ModInstallPlanItem, "id" | "requiredBy" | "installed">;

type ModrinthSearchResponse = {
  readonly hits?: readonly ModrinthSearchHit[];
};

type ModrinthSearchHit = {
  readonly project_id?: string;
  readonly slug?: string;
  readonly title?: string;
  readonly description?: string;
  readonly author?: string;
  readonly icon_url?: string | null;
  readonly downloads?: number;
};

type ModrinthProject = {
  readonly id?: string;
  readonly slug?: string;
  readonly title?: string;
  readonly description?: string;
};

type ModrinthVersion = {
  readonly id: string;
  readonly project_id: string;
  readonly name?: string;
  readonly version_number: string;
  readonly date_published?: string;
  readonly game_versions: readonly string[];
  readonly loaders: readonly string[];
  readonly dependencies: readonly ModrinthDependency[];
  readonly files: readonly ModrinthFile[];
};

type ModrinthDependency = {
  readonly version_id?: string | null;
  readonly project_id?: string | null;
  readonly dependency_type: "required" | "optional" | "incompatible" | "embedded";
};

type ModrinthFile = {
  readonly hashes?: {
    readonly sha1?: string;
  };
  readonly url?: string;
  readonly filename?: string;
  readonly primary?: boolean;
  readonly size?: number;
};

type CurseForgeApiResponse<T> = {
  readonly data: T;
};

type CurseForgeMod = {
  readonly id: number;
  readonly name?: string;
  readonly slug?: string;
  readonly summary?: string;
  readonly downloadCount?: number;
  readonly logo?: {
    readonly thumbnailUrl?: string;
    readonly url?: string;
  };
  readonly links?: {
    readonly websiteUrl?: string;
  };
  readonly authors?: ReadonlyArray<{ readonly name?: string }>;
};

type CurseForgeFile = {
  readonly id: number;
  readonly modId?: number;
  readonly displayName?: string;
  readonly fileName?: string;
  readonly fileDate?: string;
  readonly fileLength?: number;
  readonly downloadUrl?: string | null;
  readonly gameVersions?: readonly string[];
  readonly hashes?: ReadonlyArray<{ readonly algo?: number; readonly value?: string }>;
  readonly dependencies?: ReadonlyArray<{ readonly modId?: number; readonly relationType?: number }>;
};

const modIndexFile = new ObjectFileMapper<ModIndexFile>(PATH_MOD_INDEX, defaultModIndex);

/**
 * @ipcApi
 * @parallel true
 */
export async function get_instance_mods({ inst_name: instName }: GetInstanceModsArg): Promise<InstanceModsView> {
  const index = normalizeModIndex(await modIndexFile.get());
  return buildInstanceModsView(index, instName);
}

/**
 * @ipcApi
 * @parallel true
 */
export async function search_mod_projects({
  inst_name: instName,
  source,
  query,
  offset = 0,
}: SearchModProjectsArg): Promise<readonly ModSearchResult[]> {
  const target = await getInstanceTarget(instName);
  assertModdedTarget(target);

  if (source === "modrinth") {
    return searchModrinthProjects(target, query, offset);
  }
  return searchCurseForgeProjects(target, query, offset);
}

/**
 * @ipcApi
 * @parallel true
 */
export async function resolve_mod_install({
  inst_name: instName,
  source,
  project_id: projectId,
}: ResolveModInstallArg): Promise<ModInstallPlan> {
  const target = await getInstanceTarget(instName);
  assertModdedTarget(target);
  const index = normalizeModIndex(await modIndexFile.get());

  if (source === "modrinth") {
    return resolveModrinthInstall(index, instName, target, projectId);
  }
  return resolveCurseForgeInstall(index, instName, target, projectId);
}

/**
 * @ipcApi
 * @parallel false
 */
export async function install_mod_plan(
  { plan }: InstallModPlanArg,
  onProgress: ProgressCallback,
  abortSignal: AbortSignal,
): Promise<InstanceModsView> {
  abortSignal.throwIfAborted();
  onProgress(["stage", { key: "mods" }]);

  const freshPlan = await resolve_mod_install({
    inst_name: plan.instName,
    source: plan.source,
    project_id: plan.projectId,
  });
  if (freshPlan.errors.length > 0) {
    throw new Error(freshPlan.errors.join("\n"));
  }

  const index = normalizeModIndex(await modIndexFile.get());
  const now = new Date().toISOString();
  let finished = 0;
  const total = freshPlan.items.length;
  const updateProgress = () => onProgress(["counts", [finished, total]]);
  updateProgress();

  for (const item of freshPlan.items) {
    abortSignal.throwIfAborted();
    await ensureGlobalModFile(item, abortSignal);
    const existing = index.mods[item.id];
    index.mods[item.id] = {
      id: item.id,
      state: "tracked",
      name: item.projectTitle,
      filename: sanitizeFileName(item.fileName),
      sha1: item.sha1,
      size: item.size,
      loaders: item.loaders,
      minecraftVersions: item.minecraftVersions,
      createdAt: existing?.createdAt ?? now,
      updatedAt: now,
      source: item.source,
      projectId: item.projectId,
      projectSlug: item.projectSlug,
      versionId: item.versionId,
      versionNumber: item.versionNumber,
      fileId: item.fileId,
      sourceUrl: item.sourceUrl,
      downloadUrl: item.downloadUrl,
      dependencies: item.dependencies,
    };
    const instance = ensureStoredInstance(index, freshPlan.instName);
    instance.mods[item.id] = {
      enabled: true,
      filename: sanitizeFileName(item.fileName),
      sha1: item.sha1,
    };
    finished += 1;
    updateProgress();
  }

  await syncInstanceMods(index, freshPlan.instName);
  await modIndexFile.setAndFlush(index);
  return buildInstanceModsView(index, freshPlan.instName);
}

/**
 * @ipcApi
 * @parallel false
 */
export async function import_untracked_mod({
  inst_name: instName,
  file_name: fileName,
  metadata,
}: ImportUntrackedModArg): Promise<InstanceModsView> {
  const sourceFile = pjoin(getInstanceModsDir(instName), assertSafeFileName(fileName));
  if (!(await isFile(sourceFile))) {
    throw new Error(`Mod file ${fileName} was not found in this instance.`);
  }

  const stat = await fs.promises.stat(sourceFile);
  const sha1 = await getSha1(sourceFile);
  const index = normalizeModIndex(await modIndexFile.get());
  const now = new Date().toISOString();
  const id = `manual:${sha1}`;
  const globalFile = getGlobalModFilePath(sha1);

  await fs.promises.mkdir(path.dirname(globalFile), { recursive: true });
  if (!(await isFile(globalFile))) {
    await fs.promises.copyFile(sourceFile, globalFile);
  }

  const existing = index.mods[id];
  index.mods[id] = {
    id,
    state: "manual",
    name: normalizeRequiredString(metadata.name, "Mod name"),
    filename: sanitizeFileName(fileName),
    sha1,
    size: stat.size,
    loaders: normalizeLoaders(metadata.loaders),
    minecraftVersions: normalizeStringList(metadata.minecraftVersions, "Minecraft versions"),
    createdAt: existing?.createdAt ?? now,
    updatedAt: now,
  };

  const instance = ensureStoredInstance(index, instName);
  instance.mods[id] = {
    enabled: true,
    filename: sanitizeFileName(fileName),
    sha1,
  };

  await syncInstanceMods(index, instName);
  await modIndexFile.setAndFlush(index);
  return buildInstanceModsView(index, instName);
}

/**
 * @ipcApi
 * @parallel false
 */
export async function set_instance_mod_enabled({
  inst_name: instName,
  mod_id: modId,
  enabled,
}: SetInstanceModEnabledArg): Promise<InstanceModsView> {
  const index = normalizeModIndex(await modIndexFile.get());
  const mod = index.mods[modId];
  if (!mod) {
    throw new Error(`Mod ${modId} was not found.`);
  }

  const instance = ensureStoredInstance(index, instName);
  if (enabled) {
    instance.mods[modId] = {
      enabled: true,
      filename: sanitizeFileName(mod.filename),
      sha1: mod.sha1,
    };
  } else {
    delete instance.mods[modId];
  }

  await syncInstanceMods(index, instName);
  await modIndexFile.setAndFlush(index);
  return buildInstanceModsView(index, instName);
}

async function buildInstanceModsView(index: ModIndexFile, instName: string): Promise<InstanceModsView> {
  const target = await getInstanceTarget(instName);
  const settings = await getLauncherSettings();
  const instance = ensureStoredInstance(index, instName);
  const selected: InstanceModEntry[] = Object.entries(instance.mods)
    .map(([modId, selection]) => {
      const mod = index.mods[modId];
      if (!mod) {
        return null;
      }
      const entry: InstanceModEntry = {
        mod,
        enabled: selection.enabled,
        installedFilename: selection.filename,
        compatible: isModCompatible(mod, target),
      };
      return entry;
    })
    .filter((entry): entry is InstanceModEntry => entry !== null)
    .sort((left, right) => left.mod.name.localeCompare(right.mod.name));

  const selectedIds = new Set(selected.map((entry) => entry.mod.id));
  const compatibleGlobal = Object.values(index.mods)
    .filter((mod) => !selectedIds.has(mod.id) && isModCompatible(mod, target))
    .map((mod) => ({
      mod,
      enabled: false,
      installedFilename: null,
      compatible: true,
    }))
    .sort((left, right) => left.mod.name.localeCompare(right.mod.name));

  return {
    target,
    dependencyInstallMode: settings.modManager.dependencyInstallMode,
    curseForgeReady: Boolean(getCurseForgeApiKey(settings)),
    selected,
    compatibleManual: compatibleGlobal.filter((entry) => entry.mod.state === "manual"),
    compatibleTracked: compatibleGlobal.filter((entry) => entry.mod.state === "tracked"),
    untracked: await scanUntrackedMods(index, instName),
  };
}

async function searchModrinthProjects(
  target: InstanceModTarget,
  query: string,
  offset: number,
): Promise<readonly ModSearchResult[]> {
  const facets = [
    ["project_type:mod"],
    [`versions:${target.minecraftVersion}`],
    [`categories:${target.loader}`],
  ];
  const params = new URLSearchParams({
    query,
    facets: JSON.stringify(facets),
    index: "relevance",
    limit: "20",
    offset: String(Math.max(0, offset)),
  });
  const response = await fetchJson<ModrinthSearchResponse>(`${MODRINTH_API_BASE}/search?${params}`);
  return (response.hits ?? []).map((hit): ModSearchResult => ({
    source: "modrinth",
    projectId: String(hit.project_id ?? hit.slug ?? ""),
    slug: hit.slug ?? null,
    title: hit.title ?? hit.slug ?? hit.project_id ?? "Unknown Modrinth project",
    description: hit.description ?? "",
    author: hit.author ?? null,
    iconUrl: hit.icon_url ?? null,
    downloads: hit.downloads ?? 0,
  })).filter((result) => result.projectId.length > 0);
}

async function searchCurseForgeProjects(
  target: InstanceModTarget,
  query: string,
  offset: number,
): Promise<readonly ModSearchResult[]> {
  const params = new URLSearchParams({
    gameId: CURSEFORGE_MINECRAFT_GAME_ID,
    classId: CURSEFORGE_MOD_CLASS_ID,
    searchFilter: query,
    gameVersion: target.minecraftVersion,
    modLoaderType: String(curseForgeLoaderType(target.loader)),
    pageSize: "20",
    index: String(Math.max(0, offset)),
    sortField: "2",
    sortOrder: "desc",
  });
  const response = await fetchCurseForge<CurseForgeMod[]>(`/v1/mods/search?${params}`);
  return response.map((mod) => ({
    source: "curseforge",
    projectId: String(mod.id),
    slug: mod.slug ?? null,
    title: mod.name ?? `CurseForge mod ${mod.id}`,
    description: mod.summary ?? "",
    author: mod.authors?.[0]?.name ?? null,
    iconUrl: mod.logo?.thumbnailUrl ?? mod.logo?.url ?? null,
    downloads: mod.downloadCount ?? 0,
  }));
}

async function resolveModrinthInstall(
  index: ModIndexFile,
  instName: string,
  target: InstanceModTarget,
  projectId: string,
): Promise<ModInstallPlan> {
  const state = createResolveState(index, instName, target, "modrinth", projectId);

  const resolveProject = async (
    currentProjectId: string,
    requiredBy: readonly string[],
    exactVersionId: string | null = null,
  ): Promise<void> => {
    const version = exactVersionId
      ? await fetchModrinthVersion(exactVersionId)
      : await selectLatestModrinthVersion(currentProjectId, target);
    const resolvedProjectId = version.project_id || currentProjectId;
    const key = trackedModId("modrinth", resolvedProjectId);

    if (state.visiting.has(key)) {
      state.errors.push(`Dependency cycle detected at ${resolvedProjectId}.`);
      return;
    }
    if (state.items.has(key)) {
      mergeRequiredBy(state.items.get(key), requiredBy);
      return;
    }
    if (!isVersionCompatible(version.game_versions, version.loaders, target)) {
      state.errors.push(`Modrinth project ${resolvedProjectId} has no compatible version for ${target.minecraftVersion} ${target.loader}.`);
      return;
    }

    state.visiting.add(key);
    try {
      const project = await fetchModrinthProject(resolvedProjectId);
      const file = selectModrinthPrimaryFile(version);
      if (!file.url || !file.filename || !file.hashes?.sha1 || typeof file.size !== "number") {
        state.errors.push(`Modrinth project ${resolvedProjectId} has a compatible version without a downloadable primary file.`);
        return;
      }

      const dependencies = version.dependencies.map((dependency) => ({
        source: "modrinth" as const,
        projectId: dependency.project_id ?? "",
        versionId: dependency.version_id ?? null,
        dependencyType: dependency.dependency_type,
      }));

      state.items.set(key, {
        id: key,
        source: "modrinth",
        projectId: resolvedProjectId,
        projectSlug: project.slug ?? null,
        projectTitle: project.title ?? version.name ?? resolvedProjectId,
        versionId: version.id,
        versionNumber: version.version_number,
        fileId: null,
        fileName: file.filename,
        sha1: file.hashes.sha1.toLowerCase(),
        size: file.size,
        downloadUrl: file.url,
        sourceUrl: project.slug ? `https://modrinth.com/mod/${project.slug}` : `https://modrinth.com/mod/${resolvedProjectId}`,
        loaders: normalizeLoaders(version.loaders),
        minecraftVersions: [...version.game_versions],
        dependencies,
        requiredBy: [...requiredBy],
        installed: await isGlobalModFileInstalled(file.hashes.sha1.toLowerCase()),
      });

      for (const dependency of version.dependencies) {
        if (dependency.dependency_type !== "required") {
          continue;
        }
        if (dependency.project_id) {
          await resolveProject(dependency.project_id, [project.title ?? resolvedProjectId], dependency.version_id ?? null);
        } else if (dependency.version_id) {
          const dependencyVersion = await fetchModrinthVersion(dependency.version_id);
          await resolveProject(dependencyVersion.project_id, [project.title ?? resolvedProjectId], dependency.version_id);
        } else {
          state.errors.push(`Modrinth project ${resolvedProjectId} has a required dependency without a project id.`);
        }
      }
    } finally {
      state.visiting.delete(key);
    }
  };

  await resolveProject(projectId, []);
  return finishResolveState(state);
}

async function resolveCurseForgeInstall(
  index: ModIndexFile,
  instName: string,
  target: InstanceModTarget,
  projectId: string,
): Promise<ModInstallPlan> {
  const state = createResolveState(index, instName, target, "curseforge", projectId);

  const resolveProject = async (currentProjectId: string, requiredBy: readonly string[]): Promise<void> => {
    const key = trackedModId("curseforge", currentProjectId);
    if (state.visiting.has(key)) {
      state.errors.push(`Dependency cycle detected at CurseForge mod ${currentProjectId}.`);
      return;
    }
    if (state.items.has(key)) {
      mergeRequiredBy(state.items.get(key), requiredBy);
      return;
    }

    state.visiting.add(key);
    try {
      const mod = await fetchCurseForgeMod(currentProjectId);
      const file = await selectLatestCurseForgeFile(currentProjectId, target);
      const sha1 = findCurseForgeSha1(file);
      if (!sha1) {
        state.errors.push(`CurseForge mod ${mod.name ?? currentProjectId} has no SHA-1 hash for its compatible file.`);
        return;
      }
      const downloadUrl = file.downloadUrl ?? await fetchCurseForgeDownloadUrl(currentProjectId, String(file.id));
      if (!downloadUrl) {
        state.errors.push(`CurseForge mod ${mod.name ?? currentProjectId} does not expose a download URL.`);
        return;
      }

      const dependencies = (file.dependencies ?? []).map((dependency) => ({
        source: "curseforge" as const,
        projectId: dependency.modId === undefined ? "" : String(dependency.modId),
        versionId: null,
        dependencyType: curseForgeDependencyType(dependency.relationType),
      }));

      state.items.set(key, {
        id: key,
        source: "curseforge",
        projectId: String(mod.id),
        projectSlug: mod.slug ?? null,
        projectTitle: mod.name ?? `CurseForge mod ${currentProjectId}`,
        versionId: String(file.id),
        versionNumber: file.displayName ?? file.fileName ?? String(file.id),
        fileId: String(file.id),
        fileName: file.fileName ?? `${currentProjectId}-${file.id}.jar`,
        sha1,
        size: file.fileLength ?? 0,
        downloadUrl,
        sourceUrl: mod.links?.websiteUrl ?? (mod.slug ? `https://www.curseforge.com/minecraft/mc-mods/${mod.slug}` : null),
        loaders: [target.loader],
        minecraftVersions: file.gameVersions?.filter(isMinecraftVersionLike) ?? [target.minecraftVersion],
        dependencies,
        requiredBy: [...requiredBy],
        installed: await isGlobalModFileInstalled(sha1),
      });

      for (const dependency of file.dependencies ?? []) {
        if (dependency.relationType !== 3 || dependency.modId === undefined) {
          continue;
        }
        await resolveProject(String(dependency.modId), [mod.name ?? currentProjectId]);
      }
    } finally {
      state.visiting.delete(key);
    }
  };

  await resolveProject(projectId, []);
  return finishResolveState(state);
}

function createResolveState(
  index: ModIndexFile,
  instName: string,
  target: InstanceModTarget,
  source: ModSource,
  projectId: string,
) {
  return {
    index,
    instName,
    target,
    source,
    projectId,
    errors: [] as string[],
    items: new Map<string, ModInstallPlanItem>(),
    visiting: new Set<string>(),
  };
}

function finishResolveState(state: ReturnType<typeof createResolveState>): ModInstallPlan {
  return {
    instName: state.instName,
    source: state.source,
    projectId: state.projectId,
    target: state.target,
    items: [...state.items.values()],
    errors: state.errors,
  };
}

function mergeRequiredBy(item: ModInstallPlanItem | undefined, requiredBy: readonly string[]): void {
  if (!item || requiredBy.length === 0) {
    return;
  }
  const merged = [...new Set([...item.requiredBy, ...requiredBy])];
  (item as { requiredBy: readonly string[] }).requiredBy = merged;
}

async function fetchModrinthProject(projectId: string): Promise<ModrinthProject> {
  return fetchJson<ModrinthProject>(`${MODRINTH_API_BASE}/project/${encodeURIComponent(projectId)}`);
}

async function fetchModrinthVersion(versionId: string): Promise<ModrinthVersion> {
  return fetchJson<ModrinthVersion>(`${MODRINTH_API_BASE}/version/${encodeURIComponent(versionId)}`);
}

async function selectLatestModrinthVersion(projectId: string, target: InstanceModTarget): Promise<ModrinthVersion> {
  const params = new URLSearchParams({
    loaders: JSON.stringify([target.loader]),
    game_versions: JSON.stringify([target.minecraftVersion]),
    include_changelog: "false",
  });
  const versions = await fetchJson<ModrinthVersion[]>(
    `${MODRINTH_API_BASE}/project/${encodeURIComponent(projectId)}/version?${params}`,
  );
  const compatible = versions
    .filter((version) => isVersionCompatible(version.game_versions, version.loaders, target))
    .sort(compareModrinthVersionsNewestFirst);
  const selected = compatible[0];
  if (!selected) {
    throw new Error(`No compatible Modrinth version found for ${projectId}.`);
  }
  return selected;
}

function compareModrinthVersionsNewestFirst(left: ModrinthVersion, right: ModrinthVersion): number {
  return Date.parse(right.date_published ?? "") - Date.parse(left.date_published ?? "");
}

function selectModrinthPrimaryFile(version: ModrinthVersion): ModrinthFile {
  return version.files.find((file) => file.primary) ?? version.files[0] ?? {};
}

async function fetchCurseForge<T>(pathAndQuery: string): Promise<T> {
  const settings = await getLauncherSettings();
  const apiKey = getCurseForgeApiKey(settings);
  if (!apiKey) {
    throw new Error("CurseForge API key is not configured.");
  }
  const response = await fetchJson<CurseForgeApiResponse<T>>(`${CURSEFORGE_API_BASE}${pathAndQuery}`, {
    headers: {
      Accept: "application/json",
      "x-api-key": apiKey,
    },
  });
  return response.data;
}

function getCurseForgeApiKey(settings: Awaited<ReturnType<typeof getLauncherSettings>>): string | null {
  return settings.modManager.curseForgeApiKey ?? normalizeNullableString(process.env.CURSEFORGE_API_KEY);
}

async function fetchCurseForgeMod(projectId: string): Promise<CurseForgeMod> {
  return fetchCurseForge<CurseForgeMod>(`/v1/mods/${encodeURIComponent(projectId)}`);
}

async function selectLatestCurseForgeFile(projectId: string, target: InstanceModTarget): Promise<CurseForgeFile> {
  const params = new URLSearchParams({
    gameVersion: target.minecraftVersion,
    modLoaderType: String(curseForgeLoaderType(target.loader)),
    pageSize: "50",
  });
  const files = await fetchCurseForge<CurseForgeFile[]>(
    `/v1/mods/${encodeURIComponent(projectId)}/files?${params}`,
  );
  const selected = files
    .filter((file) => (file.fileName ?? "").toLowerCase().endsWith(".jar"))
    .sort((left, right) => Date.parse(right.fileDate ?? "") - Date.parse(left.fileDate ?? ""))[0];
  if (!selected) {
    throw new Error(`No compatible CurseForge file found for ${projectId}.`);
  }
  return selected;
}

async function fetchCurseForgeDownloadUrl(projectId: string, fileId: string): Promise<string | null> {
  try {
    return await fetchCurseForge<string>(
      `/v1/mods/${encodeURIComponent(projectId)}/files/${encodeURIComponent(fileId)}/download-url`,
    );
  } catch {
    return null;
  }
}

function findCurseForgeSha1(file: CurseForgeFile): string | null {
  return file.hashes?.find((hash) => hash.algo === 1 && typeof hash.value === "string")?.value?.toLowerCase() ?? null;
}

function curseForgeLoaderType(loader: ModLoaderId): number {
  if (loader === "forge") {
    return 1;
  }
  if (loader === "fabric") {
    return 4;
  }
  if (loader === "quilt") {
    return 5;
  }
  if (loader === "neoforge") {
    return 6;
  }
  throw new Error("CurseForge mod search requires a mod loader.");
}

function curseForgeDependencyType(value: number | undefined): TrackedDependency["dependencyType"] {
  if (value === 2) {
    return "optional";
  }
  if (value === 5) {
    return "incompatible";
  }
  if (value === 1 || value === 6) {
    return "embedded";
  }
  return "required";
}

async function ensureGlobalModFile(item: ModInstallPlanItem, abortSignal: AbortSignal): Promise<void> {
  const filePath = getGlobalModFilePath(item.sha1);
  await fs.promises.mkdir(path.dirname(filePath), { recursive: true });
  await downloadFile(item.downloadUrl, filePath, { sha1: item.sha1, size: item.size || undefined }, abortSignal);
}

async function syncInstanceMods(index: ModIndexFile, instName: string): Promise<void> {
  const instance = ensureStoredInstance(index, instName);
  const modsDir = getInstanceModsDir(instName);
  await fs.promises.mkdir(modsDir, { recursive: true });

  const desired = new Map<string, StoredManagedFile>();
  for (const [modId, selection] of Object.entries(instance.mods)) {
    const mod = index.mods[modId];
    if (!selection.enabled || !mod) {
      continue;
    }
    const filename = sanitizeFileName(selection.filename || mod.filename);
    if (desired.has(filename)) {
      throw new Error(`Multiple selected mods want to use ${filename}.`);
    }
    desired.set(filename, { modId, sha1: mod.sha1 });
  }

  for (const [filename, managed] of Object.entries(instance.managedFiles)) {
    const next = desired.get(filename);
    if (next?.sha1 === managed.sha1 && next.modId === managed.modId) {
      continue;
    }
    const filePath = pjoin(modsDir, filename);
    if (await isFile(filePath)) {
      const currentSha1 = await getSha1(filePath);
      if (currentSha1 === managed.sha1) {
        await fs.promises.rm(filePath, { force: true });
      }
    }
    delete instance.managedFiles[filename];
  }

  for (const [filename, managed] of desired) {
    const targetFile = pjoin(modsDir, filename);
    if (await isFile(targetFile)) {
      const currentSha1 = await getSha1(targetFile);
      if (currentSha1 !== managed.sha1) {
        throw new Error(`Cannot install ${filename}; an unmanaged file with that name already exists.`);
      }
    } else {
      const sourceFile = getGlobalModFilePath(managed.sha1);
      if (!(await isFile(sourceFile))) {
        throw new Error(`Global mod file ${managed.sha1} is missing.`);
      }
      await fs.promises.copyFile(sourceFile, targetFile);
    }
    instance.managedFiles[filename] = managed;
  }
}

async function scanUntrackedMods(index: ModIndexFile, instName: string): Promise<readonly UntrackedInstanceMod[]> {
  const modsDir = getInstanceModsDir(instName);
  if (!(await isDirectory(modsDir))) {
    return [];
  }

  const instance = ensureStoredInstance(index, instName);
  const entries = await fs.promises.readdir(modsDir, { withFileTypes: true });
  const result: UntrackedInstanceMod[] = [];
  for (const entry of entries) {
    if (!entry.isFile() || !entry.name.toLowerCase().endsWith(".jar")) {
      continue;
    }
    const filePath = pjoin(modsDir, entry.name);
    const stat = await fs.promises.stat(filePath);
    const sha1 = await getSha1(filePath);
    const managed = instance.managedFiles[entry.name];
    if (managed && managed.sha1 === sha1) {
      continue;
    }
    result.push({
      fileName: entry.name,
      sha1,
      size: stat.size,
      knownGlobalModIds: Object.values(index.mods)
        .filter((mod) => mod.sha1 === sha1)
        .map((mod) => mod.id),
      conflict: Boolean(managed && managed.sha1 !== sha1),
    });
  }
  return result.sort((left, right) => left.fileName.localeCompare(right.fileName));
}

async function getInstanceTarget(instName: string): Promise<InstanceModTarget> {
  const instanceDir = pjoin(DIR_INSTS, instName);
  const manifest = await readJsonFile<Record<string, any>>(pjoin(instanceDir, "manifest.json"));
  const patches = await readJsonFile<readonly Record<string, any>[]>(pjoin(instanceDir, "manifest_patches.json"), []);
  const metadata = isPlainObject(manifest.nmcl) && isPlainObject(manifest.nmcl.modloader)
    ? manifest.nmcl.modloader
    : {};
  const minecraftVersion =
    normalizeNullableString(metadata.vanilla) ??
    normalizeNullableString(manifest.inheritsFrom) ??
    patches.map((patch) => normalizeNullableString(patch.id)).filter((id): id is string => Boolean(id)).at(-1) ??
    normalizeNullableString(manifest.id) ??
    instName;
  const loader =
    normalizeLoaderId(metadata.type) ??
    inferLoaderFromManifest(manifest) ??
    "minecraft";
  return { minecraftVersion, loader };
}

function inferLoaderFromManifest(manifest: Record<string, any>): ModLoaderId | null {
  const gameArgs = flattenManifestArguments(manifest.arguments?.game);
  if (gameArgs.includes("--fml.neoForgeVersion") || gameArgs.includes("forgeclient")) {
    return "neoforge";
  }
  const libraries = Array.isArray(manifest.libraries) ? manifest.libraries : [];
  if (libraries.some((library) => String(library.name ?? "").startsWith("net.fabricmc:fabric-loader:"))) {
    return "fabric";
  }
  if (libraries.some((library) => String(library.name ?? "").startsWith("net.minecraftforge:forge:"))) {
    return "forge";
  }
  return null;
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

function assertModdedTarget(target: InstanceModTarget): void {
  if (target.loader === "minecraft") {
    throw new Error("This instance has no mod loader. Create or select a Fabric, Forge, NeoForge, or Quilt instance first.");
  }
}

function isModCompatible(mod: StoredMod, target: InstanceModTarget): boolean {
  return mod.minecraftVersions.includes(target.minecraftVersion) && mod.loaders.includes(target.loader);
}

function isVersionCompatible(
  minecraftVersions: readonly string[],
  loaders: readonly string[],
  target: InstanceModTarget,
): boolean {
  return minecraftVersions.includes(target.minecraftVersion) && normalizeLoaders(loaders).includes(target.loader);
}

function trackedModId(source: ModSource, projectId: string): string {
  return `${source}:${projectId}`;
}

function getInstanceModsDir(instName: string): string {
  return pjoin(DIR_INSTS, instName, "mods");
}

function getGlobalModFilePath(sha1: string): string {
  return pjoin(DIR_MOD_FILES, `${sha1.toLowerCase()}.jar`);
}

async function isGlobalModFileInstalled(sha1: string): Promise<boolean> {
  return isFile(getGlobalModFilePath(sha1));
}

async function getSha1(filePath: string): Promise<string> {
  const sha1 = (await getFileHash(filePath, ["sha1"])).sha1;
  if (!sha1) {
    throw new Error(`Could not calculate SHA-1 for ${filePath}.`);
  }
  return sha1.toLowerCase();
}

function ensureStoredInstance(index: ModIndexFile, instName: string): StoredInstanceMods {
  const existing = index.instances[instName];
  if (existing) {
    return existing;
  }
  const created = {
    mods: {},
    managedFiles: {},
  };
  index.instances[instName] = created;
  return created;
}

function defaultModIndex(): ModIndexFile {
  return {
    version: MOD_INDEX_VERSION,
    mods: {},
    instances: {},
  };
}

function normalizeModIndex(input: Partial<ModIndexFile>): ModIndexFile {
  return {
    version: MOD_INDEX_VERSION,
    mods: Object.fromEntries(
      Object.entries(input.mods ?? {})
        .filter(([, mod]) => isPlainObject(mod))
        .map(([id, mod]) => [id, normalizeStoredMod(id, mod)]),
    ),
    instances: Object.fromEntries(
      Object.entries(input.instances ?? {})
        .filter(([, instance]) => isPlainObject(instance))
        .map(([id, instance]) => [id, normalizeStoredInstance(instance)]),
    ),
  };
}

function normalizeStoredMod(id: string, input: Record<string, any>): StoredMod {
  const common = {
    id,
    name: normalizeRequiredString(input.name, "Mod name"),
    filename: sanitizeFileName(input.filename),
    sha1: normalizeRequiredString(input.sha1, "Mod SHA-1").toLowerCase(),
    size: typeof input.size === "number" && input.size >= 0 ? input.size : 0,
    loaders: normalizeLoaders(input.loaders),
    minecraftVersions: normalizeStringList(input.minecraftVersions, "Minecraft versions"),
    createdAt: normalizeNullableString(input.createdAt) ?? new Date().toISOString(),
    updatedAt: normalizeNullableString(input.updatedAt) ?? new Date().toISOString(),
  };
  if (input.state === "tracked") {
    const source = input.source === "curseforge" ? "curseforge" : "modrinth";
    return {
      ...common,
      state: "tracked",
      source,
      projectId: normalizeRequiredString(input.projectId, "Project id"),
      projectSlug: normalizeNullableString(input.projectSlug),
      versionId: normalizeRequiredString(input.versionId, "Version id"),
      versionNumber: normalizeRequiredString(input.versionNumber, "Version number"),
      fileId: normalizeNullableString(input.fileId),
      sourceUrl: normalizeNullableString(input.sourceUrl),
      downloadUrl: normalizeRequiredString(input.downloadUrl, "Download URL"),
      dependencies: normalizeTrackedDependencies(input.dependencies),
    };
  }
  return {
    ...common,
    state: "manual",
  };
}

function normalizeStoredInstance(input: Record<string, any>): StoredInstanceMods {
  return {
    mods: Object.fromEntries(
      Object.entries(input.mods ?? {})
        .filter(([, value]) => isPlainObject(value))
        .map(([id, value]) => {
          const selection = value as Record<string, unknown>;
          return [
            id,
            {
              enabled: selection.enabled !== false,
              filename: sanitizeFileName(selection.filename),
              sha1: normalizeRequiredString(selection.sha1, "Selection SHA-1").toLowerCase(),
            },
          ];
        }),
    ),
    managedFiles: Object.fromEntries(
      Object.entries(input.managedFiles ?? {})
        .filter(([, value]) => isPlainObject(value))
        .map(([filename, value]) => {
          const managed = value as Record<string, unknown>;
          return [
            sanitizeFileName(filename),
            {
              modId: normalizeRequiredString(managed.modId, "Managed mod id"),
              sha1: normalizeRequiredString(managed.sha1, "Managed SHA-1").toLowerCase(),
            },
          ];
        }),
    ),
  };
}

function normalizeTrackedDependencies(input: unknown): readonly TrackedDependency[] {
  if (!Array.isArray(input)) {
    return [];
  }
  return input
    .filter(isPlainObject)
    .map((dependency) => ({
      source: dependency.source === "curseforge" ? "curseforge" as const : "modrinth" as const,
      projectId: normalizeNullableString(dependency.projectId) ?? "",
      versionId: normalizeNullableString(dependency.versionId),
      dependencyType:
        dependency.dependencyType === "optional" ||
        dependency.dependencyType === "incompatible" ||
        dependency.dependencyType === "embedded"
          ? dependency.dependencyType
          : "required",
    }));
}

function normalizeLoaders(input: unknown): ModLoaderId[] {
  const raw = Array.isArray(input) ? input : [];
  const result = raw
    .map(normalizeLoaderId)
    .filter((loader): loader is ModLoaderId => loader !== null);
  return [...new Set(result)];
}

function normalizeLoaderId(value: unknown): ModLoaderId | null {
  const normalized = String(value ?? "").trim().toLowerCase();
  if (normalized === "fabric" || normalized === "fabrics") {
    return "fabric";
  }
  if (normalized === "neoforge" || normalized === "neo forge") {
    return "neoforge";
  }
  if (normalized === "forge") {
    return "forge";
  }
  if (normalized === "quilt") {
    return "quilt";
  }
  if (normalized === "minecraft" || normalized === "vanilla") {
    return "minecraft";
  }
  return null;
}

function normalizeStringList(input: unknown, label: string): string[] {
  const values = Array.isArray(input) ? input : [];
  const result = values
    .map((value) => normalizeNullableString(value))
    .filter((value): value is string => value !== null);
  if (result.length === 0) {
    throw new Error(`${label} must contain at least one value.`);
  }
  return [...new Set(result)];
}

function normalizeRequiredString(value: unknown, label: string): string {
  const normalized = normalizeNullableString(value);
  if (!normalized) {
    throw new Error(`${label} is required.`);
  }
  return normalized;
}

function sanitizeFileName(value: unknown): string {
  const raw = normalizeRequiredString(value, "File name");
  const base = raw.split(/[\\/]/).pop() ?? raw;
  const safe = base.replace(/[<>:"/\\|?*\u0000-\u001f]/g, "_");
  if (!safe.toLowerCase().endsWith(".jar")) {
    return `${safe}.jar`;
  }
  return safe;
}

function assertSafeFileName(fileName: string): string {
  const safe = sanitizeFileName(fileName);
  if (safe !== fileName) {
    throw new Error("Mod file name is not valid.");
  }
  return safe;
}

function normalizeNullableString(value: unknown): string | null {
  if (typeof value !== "string" && typeof value !== "number") {
    return null;
  }
  const trimmed = String(value).trim();
  return trimmed.length > 0 ? trimmed : null;
}

function isMinecraftVersionLike(value: string): boolean {
  return /^\d+(?:\.\d+)*(?:[-\w.]*)?$/.test(value);
}

async function readJsonFile<T>(filePath: string, fallback?: T): Promise<T> {
  try {
    return JSON.parse(await fs.promises.readFile(filePath, "utf8")) as T;
  } catch (error) {
    if (fallback !== undefined && isNodeError(error) && error.code === "ENOENT") {
      return fallback;
    }
    throw error;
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

async function isDirectory(filePath: string): Promise<boolean> {
  try {
    return (await fs.promises.stat(filePath)).isDirectory();
  } catch (error) {
    if (isNodeError(error) && error.code === "ENOENT") {
      return false;
    }
    throw error;
  }
}

function isPlainObject(value: unknown): value is Record<string, any> {
  return value !== null && typeof value === "object" && !Array.isArray(value);
}

function isNodeError(error: unknown): error is NodeJS.ErrnoException {
  return error instanceof Error && "code" in error;
}
