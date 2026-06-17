import path, { join as pjoin } from "node:path";

import { ObjectFileMapper } from "../utils/common.js";

const DIR_MC = pjoin(process.cwd(), ".minecraft");
const PATH_SETTINGS_JSON = path.join(DIR_MC, "nmcl-settings.json");
const SETTINGS_VERSION = 1;

export type LocaleId = "en" | "zh-CN";
export type DownloadMirrorMode = "official" | "custom";
export type DependencyInstallMode = "preview" | "auto";

export type DownloadMirrorSettings = {
  readonly mode: DownloadMirrorMode;
  readonly customBaseUrl: string | null;
};

export type ModManagerSettings = {
  readonly curseForgeApiKey: string | null;
  readonly dependencyInstallMode: DependencyInstallMode;
};

export type InstanceSettingsProfile = {
  readonly javaPath: string | null;
  readonly minMemoryMb: number | null;
  readonly maxMemoryMb: number | null;
  readonly selectedAccountId: string | null;
};

export type EffectiveInstanceSettings = InstanceSettingsProfile;

export type LauncherSettings = {
  readonly version: typeof SETTINGS_VERSION;
  readonly language: LocaleId;
  readonly downloadMirror: DownloadMirrorSettings;
  readonly modManager: ModManagerSettings;
  readonly defaultInstance: InstanceSettingsProfile;
  readonly instances: Record<string, InstanceSettingsProfile>;
};

export type LauncherSettingsPatch = {
  readonly language?: LocaleId;
  readonly downloadMirror?: Partial<DownloadMirrorSettings>;
  readonly modManager?: Partial<ModManagerSettings>;
  readonly defaultInstance?: Partial<InstanceSettingsProfile>;
};

export type InstanceSettingsPatch = Partial<InstanceSettingsProfile>;

export type UpdateLauncherSettingsArg = {
  readonly patch: LauncherSettingsPatch;
};

export type InstanceSettingsArg = {
  readonly inst_name: string;
};

export type UpdateInstanceSettingsArg = InstanceSettingsArg & {
  readonly patch: InstanceSettingsPatch;
};

const settingsFile = new ObjectFileMapper<LauncherSettings>(PATH_SETTINGS_JSON, defaultLauncherSettings);

/**
 * @ipcApi
 * @parallel true
 */
export async function get_launcher_settings(): Promise<LauncherSettings> {
  return getLauncherSettings();
}

/**
 * @ipcApi
 * @parallel false
 */
export async function update_launcher_settings({ patch }: UpdateLauncherSettingsArg): Promise<LauncherSettings> {
  const current = await getLauncherSettings();
  const next = normalizeLauncherSettings({
    ...current,
    language: patch.language ?? current.language,
    downloadMirror: normalizeDownloadMirror({
      ...current.downloadMirror,
      ...(patch.downloadMirror ?? {}),
    }),
    modManager: normalizeModManager({
      ...current.modManager,
      ...(patch.modManager ?? {}),
    }),
    defaultInstance: normalizeInstanceSettingsProfile({
      ...current.defaultInstance,
      ...(patch.defaultInstance ?? {}),
    }),
  });
  validateAllEffectiveMemory(next);
  await settingsFile.setAndFlush(next);
  return next;
}

/**
 * @ipcApi
 * @parallel true
 */
export async function get_instance_settings({ inst_name: instName }: InstanceSettingsArg): Promise<InstanceSettingsProfile> {
  const settings = await getLauncherSettings();
  return settings.instances[instName] ?? emptyInstanceSettingsProfile();
}

/**
 * @ipcApi
 * @parallel false
 */
export async function update_instance_settings({
  inst_name: instName,
  patch,
}: UpdateInstanceSettingsArg): Promise<InstanceSettingsProfile> {
  const settings = await getLauncherSettings();
  const nextProfile = normalizeInstanceSettingsProfile({
    ...(settings.instances[instName] ?? emptyInstanceSettingsProfile()),
    ...patch,
  });
  const next = normalizeLauncherSettings({
    ...settings,
    instances: {
      ...settings.instances,
      [instName]: nextProfile,
    },
  });
  validateEffectiveMemory(next.defaultInstance, nextProfile);
  await settingsFile.setAndFlush(next);
  return nextProfile;
}

/**
 * @ipcApi
 * @parallel true
 */
export async function get_effective_instance_settings({
  inst_name: instName,
}: InstanceSettingsArg): Promise<EffectiveInstanceSettings> {
  return getEffectiveInstanceSettings(instName);
}

export async function getLauncherSettings(): Promise<LauncherSettings> {
  const settings = await settingsFile.get();
  const normalized = normalizeLauncherSettings(settings);
  if (JSON.stringify(settings) !== JSON.stringify(normalized)) {
    await settingsFile.setAndFlush(normalized);
  }
  return normalized;
}

export async function getEffectiveInstanceSettings(instName: string): Promise<EffectiveInstanceSettings> {
  const settings = await getLauncherSettings();
  const instanceSettings = settings.instances[instName] ?? emptyInstanceSettingsProfile();
  const effective = {
    javaPath: instanceSettings.javaPath ?? settings.defaultInstance.javaPath,
    minMemoryMb: instanceSettings.minMemoryMb ?? settings.defaultInstance.minMemoryMb,
    maxMemoryMb: instanceSettings.maxMemoryMb ?? settings.defaultInstance.maxMemoryMb,
    selectedAccountId: instanceSettings.selectedAccountId ?? settings.defaultInstance.selectedAccountId,
  };
  validateMemoryRange(effective, "Effective memory");
  return effective;
}

export function normalizeInstanceSettingsProfile(input: Partial<InstanceSettingsProfile>): InstanceSettingsProfile {
  const profile = {
    javaPath: normalizeNullableAbsolutePath(input.javaPath, "Java path"),
    minMemoryMb: normalizeNullableMemory(input.minMemoryMb, "Minimum memory"),
    maxMemoryMb: normalizeNullableMemory(input.maxMemoryMb, "Maximum memory"),
    selectedAccountId: normalizeNullableString(input.selectedAccountId),
  };

  validateMemoryRange(profile, "Memory");

  return profile;
}

function defaultLauncherSettings(): LauncherSettings {
  return {
    version: SETTINGS_VERSION,
    language: "en",
    downloadMirror: {
      mode: "official",
      customBaseUrl: null,
    },
    modManager: {
      curseForgeApiKey: null,
      dependencyInstallMode: "preview",
    },
    defaultInstance: emptyInstanceSettingsProfile(),
    instances: {},
  };
}

function emptyInstanceSettingsProfile(): InstanceSettingsProfile {
  return {
    javaPath: null,
    minMemoryMb: null,
    maxMemoryMb: null,
    selectedAccountId: null,
  };
}

function normalizeLauncherSettings(input: Partial<LauncherSettings>): LauncherSettings {
  const defaults = defaultLauncherSettings();
  return {
    version: SETTINGS_VERSION,
    language: input.language === "zh-CN" ? "zh-CN" : defaults.language,
    downloadMirror: normalizeDownloadMirror(input.downloadMirror ?? defaults.downloadMirror),
    modManager: normalizeModManager(input.modManager ?? defaults.modManager),
    defaultInstance: normalizeInstanceSettingsProfile(input.defaultInstance ?? defaults.defaultInstance),
    instances: normalizeInstanceSettingsMap(input.instances),
  };
}

function normalizeDownloadMirror(input: Partial<DownloadMirrorSettings>): DownloadMirrorSettings {
  return {
    mode: input.mode === "custom" ? "custom" : "official",
    customBaseUrl: normalizeNullableString(input.customBaseUrl),
  };
}

function normalizeModManager(input: Partial<ModManagerSettings>): ModManagerSettings {
  return {
    curseForgeApiKey: normalizeNullableString(input.curseForgeApiKey),
    dependencyInstallMode: input.dependencyInstallMode === "auto" ? "auto" : "preview",
  };
}

function normalizeInstanceSettingsMap(
  input: Record<string, Partial<InstanceSettingsProfile>> | undefined,
): Record<string, InstanceSettingsProfile> {
  const result: Record<string, InstanceSettingsProfile> = {};
  for (const [instName, profile] of Object.entries(input ?? {})) {
    result[instName] = normalizeInstanceSettingsProfile(profile);
  }
  return result;
}

function validateAllEffectiveMemory(settings: LauncherSettings): void {
  validateMemoryRange(settings.defaultInstance, "Memory");
  for (const instanceProfile of Object.values(settings.instances)) {
    validateEffectiveMemory(settings.defaultInstance, instanceProfile);
  }
}

function validateEffectiveMemory(
  defaultProfile: InstanceSettingsProfile,
  instanceProfile: InstanceSettingsProfile,
): void {
  validateMemoryRange(
    {
      minMemoryMb: instanceProfile.minMemoryMb ?? defaultProfile.minMemoryMb,
      maxMemoryMb: instanceProfile.maxMemoryMb ?? defaultProfile.maxMemoryMb,
    },
    "Effective memory",
  );
}

function validateMemoryRange(
  profile: Pick<InstanceSettingsProfile, "minMemoryMb" | "maxMemoryMb">,
  label: string,
): void {
  if (
    profile.minMemoryMb !== null &&
    profile.maxMemoryMb !== null &&
    profile.minMemoryMb > profile.maxMemoryMb
  ) {
    throw new Error(`${label} minimum must be less than or equal to maximum.`);
  }
}

function normalizeNullableAbsolutePath(value: unknown, label: string): string | null {
  const normalized = normalizeNullableString(value);
  if (normalized === null) {
    return null;
  }
  if (!path.isAbsolute(normalized)) {
    throw new Error(`${label} must be an absolute path.`);
  }
  return normalized;
}

function normalizeNullableMemory(value: unknown, label: string): number | null {
  if (value === null || value === undefined || value === "") {
    return null;
  }

  const parsed = typeof value === "number" ? value : Number(value);
  if (!Number.isSafeInteger(parsed) || parsed <= 0) {
    throw new Error(`${label} must be a positive integer MB value.`);
  }
  return parsed;
}

function normalizeNullableString(value: unknown): string | null {
  if (typeof value !== "string") {
    return null;
  }

  const trimmed = value.trim();
  return trimmed.length > 0 ? trimmed : null;
}
