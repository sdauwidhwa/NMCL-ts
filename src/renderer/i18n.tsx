import {
  createContext,
  useCallback,
  useContext,
  useEffect,
  useMemo,
  useState,
  type ReactNode,
} from "react";

export const localeOptions = [
  { id: "en", labelKey: "language.english" },
  { id: "zh-CN", labelKey: "language.simplifiedChinese" },
] as const;

export type LocaleId = (typeof localeOptions)[number]["id"];

const enMessages = {
  "app.title": "Minecraft Launcher",
  "app.preloadDisconnected": "Electron preload is not connected.",
  "app.instanceCount": "{count} instance(s)",
  "language.label": "Language",
  "language.english": "English",
  "language.simplifiedChinese": "简体中文",
  "nav.newInstance": "New Instance",
  "nav.refreshInstances": "Refresh Instances",
  "nav.instances": "Instances",
  "nav.noInstances": "No instances",
  "nav.java": "Java",
  "nav.accounts": "Accounts",
  "nav.settings": "Settings",
  "common.close": "Close",
  "common.refresh": "Refresh",
  "common.abort": "Abort",
  "common.add": "Add",
  "common.search": "Search",
  "common.install": "Install",
  "common.enable": "Enable",
  "common.disable": "Disable",
  "common.remove": "Remove",
  "common.delete": "Delete",
  "common.yes": "Yes",
  "common.no": "No",
  "common.none": "None",
  "common.unknown": "unknown",
  "common.done": "Done",
  "create.title": "Instance Creation",
  "create.namePlaceholder": "New instance name",
  "create.submit": "Create Instance",
  "create.progressPrefix": "Creating",
  "create.failed": "Instance creation failed. {error}",
  "selection.minecraftVersion": "Minecraft Version",
  "selection.modLoader": "Mod Loader",
  "selection.modLoaderVersion": "Mod Loader Version",
  "selection.selected": "Selected {value}",
  "selection.filters": "Filters:",
  "instance.launch": "Launch",
  "instance.java": "Java",
  "instance.component": "Component",
  "instance.major": "Major",
  "instance.fallback": "Fallback",
  "instance.loadingJavaRequirement": "Loading Java requirement",
  "instance.launchingPrefix": "Launching {instance}",
  "instance.launched": "Launched {instance}",
  "instance.launchFailed": "Launch failed. {error}",
  "mods.title": "Mods",
  "mods.target": "Target {version} / {loader}",
  "mods.selected": "Selected Mods",
  "mods.available": "Available Global Mods",
  "mods.untracked": "Untracked Instance Jars",
  "mods.noSelected": "No selected mods",
  "mods.noAvailable": "No compatible global mods",
  "mods.noUntracked": "No untracked jars",
  "mods.addFromSource": "Add Mod",
  "mods.source": "Source",
  "mods.query": "Query",
  "mods.searchPlaceholder": "Search mods",
  "mods.searchResults": "Search Results",
  "mods.resolve": "Resolve",
  "mods.installPlan": "Install Plan",
  "mods.installingPrefix": "Installing mods",
  "mods.installFailed": "Mod install failed. {error}",
  "mods.installed": "Installed mods",
  "mods.manualImport": "Import Metadata",
  "mods.importName": "Name",
  "mods.importVersions": "Minecraft versions",
  "mods.importLoaders": "Loaders",
  "mods.importSubmit": "Track Manual Mod",
  "mods.importFailed": "Manual import failed. {error}",
  "mods.enableFailed": "Mod update failed. {error}",
  "mods.searchFailed": "Mod search failed. {error}",
  "mods.resolveFailed": "Dependency resolve failed. {error}",
  "mods.untrackedConflict": "Conflict",
  "mods.curseForgeDisabled": "CurseForge API key required",
  "mods.downloads": "{count} downloads",
  "mods.requiredBy": "required by {names}",
  "accounts.title": "Manage Accounts",
  "accounts.noAccounts": "No accounts",
  "java.title": "Managed Java",
  "java.loadingRuntimes": "Loading Java runtimes",
  "java.noRuntimes": "No Java runtimes",
  "java.installRepair": "Install/Repair",
  "java.runtimeVersion": "Java {major} / {version}",
  "java.status.installing": "Installing",
  "java.status.installed": "Installed",
  "java.status.missing": "Missing",
  "java.installingPrefix": "Installing {component}",
  "java.installedRuntime": "Installed {component}",
  "java.installFailed": "Java install failed. {error}",
  "settings.title": "Settings",
  "settings.launcher": "Launcher",
  "settings.defaultProfile": "Default Instance Profile",
  "settings.instanceOverrides": "Instance Overrides",
  "settings.loading": "Loading settings",
  "settings.mirrorMode": "Download mirror",
  "settings.mirror.official": "Official",
  "settings.mirror.custom": "Custom",
  "settings.customMirrorBaseUrl": "Custom mirror base URL",
  "settings.customMirrorPlaceholder": "Stored only for now",
  "settings.saveMirror": "Save Mirror",
  "settings.modManager": "Mod Manager",
  "settings.curseForgeApiKey": "CurseForge API key",
  "settings.curseForgeApiKeyPlaceholder": "Required for CurseForge",
  "settings.dependencyInstallMode": "Dependencies",
  "settings.dependencyMode.preview": "Preview before install",
  "settings.dependencyMode.auto": "Install automatically",
  "settings.saveModManager": "Save Mod Manager",
  "settings.saveProfile": "Save Profile",
  "settings.javaPath": "Java path",
  "settings.minMemoryMb": "Min memory MB",
  "settings.maxMemoryMb": "Max memory MB",
  "settings.selectedAccount": "Selected account",
  "settings.useDefault": "Use default",
  "settings.managedJava": "Managed Java",
  "settings.minecraftDefault": "Minecraft default",
  "settings.noAccount": "No account",
  "settings.effectiveJavaPath": "Effective Java",
  "settings.effectiveMemory": "Effective memory",
  "settings.effectiveAccount": "Effective account",
  "settings.memoryRange": "{min}M - {max}M",
  "settings.memoryMinOnly": "min {min}M",
  "settings.memoryMaxOnly": "max {max}M",
  "option.none": "None",
  "option.modrinth": "Modrinth",
  "option.curseforge": "CurseForge",
  "option.minecraft": "Minecraft",
  "option.fabric": "Fabric",
  "option.forge": "Forge",
  "option.quilt": "Quilt",
  "option.fabrics": "Fabric",
  "option.neoforge": "NeoForge",
  "option.release": "release",
  "option.snapshot": "snapshot",
  "option.oldAlpha": "old alpha",
  "option.oldBeta": "old beta",
  "option.stable": "stable",
  "option.nonStable": "non-stable",
  "progress.preparing": "Preparing",
  "progress.stage.java": "Java",
  "progress.stage.resources": "Resources",
  "progress.stage.launch": "Launch",
  "progress.stage.javaRuntime": "Java {component}",
  "progress.stage.neoforgeInstaller": "NeoForge installer {version}",
  "progress.stage.mods": "Mods",
  "progress.stageMessage": "{prefix}: {stage}",
  "progress.countMessage": "{prefix}: {stage} {finished}/{total}",
} as const;

export type MessageKey = keyof typeof enMessages;
export type MessageValues = Readonly<Record<string, string | number>>;
export type Translate = (key: MessageKey, values?: MessageValues) => string;

const zhCnMessages: Record<MessageKey, string> = {
  "app.title": "Minecraft 启动器",
  "app.preloadDisconnected": "Electron preload 尚未连接。",
  "app.instanceCount": "{count} 个实例",
  "language.label": "语言",
  "language.english": "English",
  "language.simplifiedChinese": "简体中文",
  "nav.newInstance": "新建实例",
  "nav.refreshInstances": "刷新实例",
  "nav.instances": "实例",
  "nav.noInstances": "没有实例",
  "nav.java": "Java",
  "nav.accounts": "账户",
  "nav.settings": "设置",
  "common.close": "关闭",
  "common.refresh": "刷新",
  "common.abort": "中止",
  "common.add": "添加",
  "common.search": "搜索",
  "common.install": "安装",
  "common.enable": "启用",
  "common.disable": "禁用",
  "common.remove": "移除",
  "common.delete": "删除",
  "common.yes": "是",
  "common.no": "否",
  "common.none": "无",
  "common.unknown": "未知",
  "common.done": "完成",
  "create.title": "创建实例",
  "create.namePlaceholder": "新实例名称",
  "create.submit": "创建实例",
  "create.progressPrefix": "创建中",
  "create.failed": "实例创建失败。{error}",
  "selection.minecraftVersion": "Minecraft 版本",
  "selection.modLoader": "模组加载器",
  "selection.modLoaderVersion": "模组加载器版本",
  "selection.selected": "已选择 {value}",
  "selection.filters": "筛选：",
  "instance.launch": "启动",
  "instance.java": "Java",
  "instance.component": "组件",
  "instance.major": "主版本",
  "instance.fallback": "回退",
  "instance.loadingJavaRequirement": "正在读取 Java 需求",
  "instance.launchingPrefix": "正在启动 {instance}",
  "instance.launched": "已启动 {instance}",
  "instance.launchFailed": "启动失败。{error}",
  "mods.title": "模组",
  "mods.target": "目标 {version} / {loader}",
  "mods.selected": "已选择模组",
  "mods.available": "可用全局模组",
  "mods.untracked": "实例中未跟踪 Jar",
  "mods.noSelected": "没有已选择模组",
  "mods.noAvailable": "没有兼容的全局模组",
  "mods.noUntracked": "没有未跟踪 Jar",
  "mods.addFromSource": "添加模组",
  "mods.source": "来源",
  "mods.query": "关键词",
  "mods.searchPlaceholder": "搜索模组",
  "mods.searchResults": "搜索结果",
  "mods.resolve": "解析",
  "mods.installPlan": "安装计划",
  "mods.installingPrefix": "正在安装模组",
  "mods.installFailed": "模组安装失败。{error}",
  "mods.installed": "已安装模组",
  "mods.manualImport": "导入元数据",
  "mods.importName": "名称",
  "mods.importVersions": "Minecraft 版本",
  "mods.importLoaders": "加载器",
  "mods.importSubmit": "跟踪手动模组",
  "mods.importFailed": "手动导入失败。{error}",
  "mods.enableFailed": "模组更新失败。{error}",
  "mods.searchFailed": "模组搜索失败。{error}",
  "mods.resolveFailed": "依赖解析失败。{error}",
  "mods.untrackedConflict": "冲突",
  "mods.curseForgeDisabled": "需要 CurseForge API key",
  "mods.downloads": "{count} 次下载",
  "mods.requiredBy": "依赖自 {names}",
  "accounts.title": "管理账户",
  "accounts.noAccounts": "没有账户",
  "java.title": "托管 Java",
  "java.loadingRuntimes": "正在加载 Java 运行时",
  "java.noRuntimes": "没有 Java 运行时",
  "java.installRepair": "安装/修复",
  "java.runtimeVersion": "Java {major} / {version}",
  "java.status.installing": "安装中",
  "java.status.installed": "已安装",
  "java.status.missing": "缺失",
  "java.installingPrefix": "正在安装 {component}",
  "java.installedRuntime": "已安装 {component}",
  "java.installFailed": "Java 安装失败。{error}",
  "settings.title": "设置",
  "settings.launcher": "启动器",
  "settings.defaultProfile": "默认实例配置",
  "settings.instanceOverrides": "实例覆盖配置",
  "settings.loading": "正在加载设置",
  "settings.mirrorMode": "下载镜像",
  "settings.mirror.official": "官方",
  "settings.mirror.custom": "自定义",
  "settings.customMirrorBaseUrl": "自定义镜像基础 URL",
  "settings.customMirrorPlaceholder": "当前仅保存",
  "settings.saveMirror": "保存镜像",
  "settings.modManager": "模组管理器",
  "settings.curseForgeApiKey": "CurseForge API key",
  "settings.curseForgeApiKeyPlaceholder": "CurseForge 需要此项",
  "settings.dependencyInstallMode": "依赖",
  "settings.dependencyMode.preview": "安装前预览",
  "settings.dependencyMode.auto": "自动安装",
  "settings.saveModManager": "保存模组管理器",
  "settings.saveProfile": "保存配置",
  "settings.javaPath": "Java 路径",
  "settings.minMemoryMb": "最小内存 MB",
  "settings.maxMemoryMb": "最大内存 MB",
  "settings.selectedAccount": "选择账户",
  "settings.useDefault": "使用默认",
  "settings.managedJava": "托管 Java",
  "settings.minecraftDefault": "Minecraft 默认",
  "settings.noAccount": "无账户",
  "settings.effectiveJavaPath": "实际 Java",
  "settings.effectiveMemory": "实际内存",
  "settings.effectiveAccount": "实际账户",
  "settings.memoryRange": "{min}M - {max}M",
  "settings.memoryMinOnly": "最小 {min}M",
  "settings.memoryMaxOnly": "最大 {max}M",
  "option.none": "无",
  "option.modrinth": "Modrinth",
  "option.curseforge": "CurseForge",
  "option.minecraft": "Minecraft",
  "option.fabric": "Fabric",
  "option.forge": "Forge",
  "option.quilt": "Quilt",
  "option.fabrics": "Fabric",
  "option.neoforge": "NeoForge",
  "option.release": "正式版",
  "option.snapshot": "快照版",
  "option.oldAlpha": "旧 Alpha",
  "option.oldBeta": "旧 Beta",
  "option.stable": "稳定版",
  "option.nonStable": "非稳定版",
  "progress.preparing": "准备中",
  "progress.stage.java": "Java",
  "progress.stage.resources": "资源",
  "progress.stage.launch": "启动",
  "progress.stage.javaRuntime": "Java {component}",
  "progress.stage.neoforgeInstaller": "NeoForge 安装器 {version}",
  "progress.stage.mods": "模组",
  "progress.stageMessage": "{prefix}：{stage}",
  "progress.countMessage": "{prefix}：{stage} {finished}/{total}",
};

const messages: Record<LocaleId, Record<MessageKey, string>> = {
  en: enMessages,
  "zh-CN": zhCnMessages,
};

type I18nContextValue = {
  readonly locale: LocaleId;
  readonly setLocale: (locale: LocaleId) => void;
  readonly t: Translate;
  readonly optionLabel: (value: string) => string;
};

const I18nContext = createContext<I18nContextValue | null>(null);

export function I18nProvider({ children }: { readonly children: ReactNode }) {
  const [locale, setLocaleState] = useState<LocaleId>("en");

  const t = useCallback(
    (key: MessageKey, values: MessageValues = {}) => interpolate(messages[locale][key], values),
    [locale],
  );

  const optionLabel = useCallback(
    (value: string): string => {
      const key = optionKeyByValue[value];
      return key ? t(key) : value;
    },
    [t],
  );

  const setLocale = useCallback((nextLocale: LocaleId) => {
    const normalized = normalizeLocale(nextLocale);
    setLocaleState(normalized);

    if (hasSettingsApi()) {
      void globalThis.api.update_launcher_settings({ patch: { language: normalized } });
    }
  }, []);

  useEffect(() => {
    if (hasSettingsApi()) {
      void loadStoredLocale(setLocaleState);
      return undefined;
    }

    const interval = window.setInterval(() => {
      if (hasSettingsApi()) {
        window.clearInterval(interval);
        void loadStoredLocale(setLocaleState);
      }
    }, 100);

    return () => window.clearInterval(interval);
  }, []);

  useEffect(() => {
    document.documentElement.lang = locale;
    document.title = t("app.title");
  }, [locale, t]);

  const value = useMemo<I18nContextValue>(
    () => ({ locale, optionLabel, setLocale, t }),
    [locale, optionLabel, setLocale, t],
  );

  return <I18nContext.Provider value={value}>{children}</I18nContext.Provider>;
}

export function useI18n(): I18nContextValue {
  const context = useContext(I18nContext);
  if (!context) {
    throw new Error("useI18n must be used inside I18nProvider.");
  }
  return context;
}

function normalizeLocale(value: string | null): LocaleId {
  return localeOptions.some((option) => option.id === value) ? (value as LocaleId) : "en";
}

async function loadStoredLocale(setLocaleState: (locale: LocaleId) => void): Promise<void> {
  const settings = await globalThis.api.get_launcher_settings();
  setLocaleState(normalizeLocale(settings.language));
}

function hasSettingsApi(): boolean {
  return typeof globalThis.api !== "undefined" && typeof globalThis.api.get_launcher_settings === "function";
}

function interpolate(template: string, values: MessageValues): string {
  return template.replace(/\{([^}]+)\}/g, (match, key: string) => {
    const value = values[key];
    return value === undefined ? match : String(value);
  });
}

const optionKeyByValue: Record<string, MessageKey> = {
  None: "option.none",
  modrinth: "option.modrinth",
  curseforge: "option.curseforge",
  minecraft: "option.minecraft",
  fabric: "option.fabric",
  forge: "option.forge",
  quilt: "option.quilt",
  Fabrics: "option.fabrics",
  NeoForge: "option.neoforge",
  neoforge: "option.neoforge",
  release: "option.release",
  snapshot: "option.snapshot",
  old_alpha: "option.oldAlpha",
  old_beta: "option.oldBeta",
  stable: "option.stable",
  "non-stable": "option.nonStable",
};
