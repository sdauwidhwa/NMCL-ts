import { useCallback, useEffect, useRef, useState, type ReactNode } from "react";

import {
  localeOptions,
  useI18n,
  type LocaleId,
  type MessageKey,
  type MessageValues,
  type Translate,
} from "./i18n";

type SelectionOptions = Awaited<ReturnType<typeof globalThis.api.list_vanilla>>;
type Accounts = Awaited<ReturnType<typeof globalThis.api.get_accounts>>;
type Account = Accounts[string];
type JavaRuntime = Awaited<ReturnType<typeof globalThis.api.list_java_runtimes>>[number];
type JavaRequirement = Awaited<ReturnType<typeof globalThis.api.get_instance_java_requirement>>;
type LauncherSettings = Awaited<ReturnType<typeof globalThis.api.get_launcher_settings>>;
type InstanceSettingsProfile = Awaited<ReturnType<typeof globalThis.api.get_instance_settings>>;
type EffectiveInstanceSettings = Awaited<ReturnType<typeof globalThis.api.get_effective_instance_settings>>;
type InstanceModsView = Awaited<ReturnType<typeof globalThis.api.get_instance_mods>>;
type InstanceModEntry = InstanceModsView["selected"][number];
type UntrackedInstanceMod = InstanceModsView["untracked"][number];
type ModSearchResult = Awaited<ReturnType<typeof globalThis.api.search_mod_projects>>[number];
type ModInstallPlan = Awaited<ReturnType<typeof globalThis.api.resolve_mod_install>>;
type ModSource = "modrinth" | "curseforge";
type ModLoaderId = "minecraft" | "fabric" | "forge" | "neoforge" | "quilt";
type StageProgressMessage = readonly [
  "stage",
  {
    readonly key: "java" | "resources" | "launch" | "javaRuntime" | "neoforgeInstaller" | "mods";
    readonly values?: Readonly<Record<string, string | number>>;
  },
];
type CountProgressMessage = readonly ["counts", readonly [finished: number, total: number]];
type ProgressMessage = StageProgressMessage | CountProgressMessage;
type ProgressStageKey = "preparing" | StageProgressMessage[1]["key"];
type NotificationMessage =
  | { readonly type: "raw"; readonly text: string }
  | { readonly type: "translated"; readonly key: MessageKey; readonly values?: MessageValues }
  | {
      readonly type: "progress";
      readonly prefixKey: MessageKey;
      readonly prefixValues?: MessageValues;
      readonly stageKey: ProgressStageKey;
      readonly stageValues?: MessageValues;
      readonly counts?: readonly [finished: number, total: number];
    };
type Notification = {
  readonly id: number;
  readonly message: NotificationMessage;
  readonly closable?: boolean;
};

type View =
  | { readonly name: "welcome" }
  | { readonly name: "create" }
  | { readonly name: "accounts" }
  | { readonly name: "java" }
  | { readonly name: "settings" }
  | { readonly name: "instance"; readonly instance: string };

const noneModloader = "None";
const fabricsModloader = "Fabrics";
const neoForgeModloader = "NeoForge";
const modloaderOptions: SelectionOptions = {
  candidates: [
    { id: noneModloader, type: "" },
    { id: fabricsModloader, type: "" },
    { id: neoForgeModloader, type: "" },
  ],
  filter_options: [],
  initial_filter_options: [],
};

let nextNotificationId = 1;

export function App() {
  const { t } = useI18n();
  const [apiReady, setApiReady] = useState(hasGeneratedApi);
  const [instances, setInstances] = useState<string[]>([]);
  const [accounts, setAccounts] = useState<Accounts>({});
  const [view, setView] = useState<View>({ name: "welcome" });
  const [sidebarWidth, setSidebarWidth] = useState(260);
  const [notifications, setNotifications] = useState<Notification[]>([]);
  const accountWatcherAbort = useRef<(() => void) | null>(null);
  const resizing = useRef(false);

  const addNotification = useCallback((message: NotificationMessage, closable = false): number => {
    const id = nextNotificationId++;
    setNotifications((current) => [...current, { id, message, closable }]);
    return id;
  }, []);

  const updateNotification = useCallback((id: number, patch: Partial<Omit<Notification, "id">>) => {
    setNotifications((current) =>
      current.map((notification) =>
        notification.id === id ? { ...notification, ...patch } : notification,
      ),
    );
  }, []);

  const removeNotification = useCallback((id: number) => {
    setNotifications((current) => current.filter((notification) => notification.id !== id));
  }, []);

  const refreshInstances = useCallback(() => {
    if (!hasGeneratedApi()) {
      return;
    }

    void globalThis.api.list_instance().then(setInstances).catch((error: unknown) => {
      addNotification(rawMessage(formatError(error)), true);
    });
  }, [addNotification]);

  const refreshAccounts = useCallback(() => {
    if (!hasGeneratedApi()) {
      return;
    }

    void globalThis.api.get_accounts().then(setAccounts).catch((error: unknown) => {
      addNotification(rawMessage(formatError(error)), true);
    });
  }, [addNotification]);

  useEffect(() => {
    if (apiReady) {
      return undefined;
    }

    const interval = window.setInterval(() => {
      if (hasGeneratedApi()) {
        setApiReady(true);
        window.clearInterval(interval);
      }
    }, 100);

    return () => window.clearInterval(interval);
  }, [apiReady, refreshAccounts, refreshInstances]);

  useEffect(() => {
    if (!apiReady || !hasGeneratedApi()) {
      return undefined;
    }

    refreshInstances();
    refreshAccounts();

    const watcher = globalThis.apiAbortable.watch_account_refresh((message) => {
      if (message.type === "account_refresh") {
        refreshAccounts();
      }
    });
    accountWatcherAbort.current = watcher.abort;

    return () => {
      watcher.abort();
      accountWatcherAbort.current = null;
    };
  }, [apiReady]);

  useEffect(() => {
    const onMouseMove = (event: MouseEvent) => {
      if (!resizing.current) {
        return;
      }
      setSidebarWidth(Math.min(Math.max(event.clientX, 190), 480));
    };
    const onMouseUp = () => {
      resizing.current = false;
    };

    window.addEventListener("mousemove", onMouseMove);
    window.addEventListener("mouseup", onMouseUp);
    return () => {
      window.removeEventListener("mousemove", onMouseMove);
      window.removeEventListener("mouseup", onMouseUp);
    };
  }, []);

  const content = (() => {
    if (!apiReady) {
      return <EmptyPanel title="NMCL" detail={t("app.preloadDisconnected")} />;
    }

    if (view.name === "create") {
      return (
        <InstanceCreation
          addNotification={addNotification}
          updateNotification={updateNotification}
          refreshInstances={refreshInstances}
        />
      );
    }

    if (view.name === "accounts") {
      return (
        <AccountsPage
          accounts={accounts}
          addNotification={addNotification}
          refreshAccounts={refreshAccounts}
        />
      );
    }

    if (view.name === "java") {
      return (
        <JavaPage
          addNotification={addNotification}
          updateNotification={updateNotification}
        />
      );
    }

    if (view.name === "settings") {
      return (
        <SettingsPage
          accounts={accounts}
          addNotification={addNotification}
        />
      );
    }

    if (view.name === "instance") {
      return (
        <InstanceDetail
          accounts={accounts}
          addNotification={addNotification}
          updateNotification={updateNotification}
          instance={view.instance}
        />
      );
    }

    return <EmptyPanel title={t("app.title")} detail={t("app.instanceCount", { count: instances.length })} />;
  })();

  return (
    <main className="app-root">
      <aside className="sidebar" style={{ width: sidebarWidth }}>
        <header className="sidebar-header">
          <h1>{t("app.title")}</h1>
          <div className={apiReady ? "connection ready" : "connection"} />
        </header>

        <div className="sidebar-actions">
          <button disabled={!apiReady} onClick={() => setView({ name: "create" })}>
            {t("nav.newInstance")}
          </button>
          <button disabled={!apiReady} onClick={refreshInstances}>
            {t("nav.refreshInstances")}
          </button>
        </div>

        <div className="nav-label">{t("nav.instances")}</div>
        <nav className="instance-list">
          {instances.length === 0 && <div className="nav-empty">{t("nav.noInstances")}</div>}
          {instances.map((instance) => (
            <button
              className={view.name === "instance" && view.instance === instance ? "selected" : ""}
              disabled={!apiReady}
              key={instance}
              onClick={() => setView({ name: "instance", instance })}
            >
              {instance}
            </button>
          ))}
        </nav>

        <div className="sidebar-footer">
          <button
            className={view.name === "java" ? "selected" : ""}
            disabled={!apiReady}
            onClick={() => setView({ name: "java" })}
          >
            {t("nav.java")}
          </button>
          <button
            className={view.name === "accounts" ? "selected" : ""}
            disabled={!apiReady}
            onClick={() => setView({ name: "accounts" })}
          >
            {t("nav.accounts")}
          </button>
          <button
            className={view.name === "settings" ? "selected" : ""}
            disabled={!apiReady}
            onClick={() => setView({ name: "settings" })}
          >
            {t("nav.settings")}
          </button>
          <LanguageSelector />
        </div>
      </aside>

      <div
        className="resizer"
        onMouseDown={(event) => {
          event.preventDefault();
          resizing.current = true;
        }}
      />

      <section className="content">{content}</section>

      <div className="notification-stack">
        {notifications.map((notification) => (
          <div className="notification" key={notification.id}>
            <span>{formatNotificationMessage(notification.message, t)}</span>
            {notification.closable && (
              <button onClick={() => removeNotification(notification.id)}>{t("common.close")}</button>
            )}
          </div>
        ))}
      </div>
    </main>
  );
}

function InstanceCreation({
  addNotification,
  updateNotification,
  refreshInstances,
}: {
  readonly addNotification: (message: NotificationMessage, closable?: boolean) => number;
  readonly updateNotification: (id: number, patch: Partial<Omit<Notification, "id">>) => void;
  readonly refreshInstances: () => void;
}) {
  const { t } = useI18n();
  const [instanceName, setInstanceName] = useState("");
  const [vanillaOptions, setVanillaOptions] = useState<SelectionOptions | null>(null);
  const [vanilla, setVanilla] = useState<string | null>(null);
  const [modloaderType, setModloaderType] = useState<string | null>(null);
  const [modloaderOptionsForVersion, setModloaderOptionsForVersion] = useState<SelectionOptions | null>(null);
  const [modloaderVersion, setModloaderVersion] = useState<string | null>(null);
  const [activeCreate, setActiveCreate] = useState<ReturnType<typeof globalThis.apiAbortable.create_instance> | null>(null);

  useEffect(() => {
    void globalThis.api.list_vanilla().then(setVanillaOptions).catch((error: unknown) => {
      addNotification(rawMessage(formatError(error)), true);
    });
  }, [addNotification]);

  useEffect(() => {
    let cancelled = false;

    if (!vanilla) {
      setModloaderOptionsForVersion(null);
      setModloaderVersion(null);
      return undefined;
    }

    const loadOptions =
      modloaderType === fabricsModloader
        ? globalThis.api.list_fabrics
        : modloaderType === neoForgeModloader
          ? globalThis.api.list_neoforge
          : null;

    if (!loadOptions) {
      setModloaderOptionsForVersion(null);
      setModloaderVersion(null);
      return undefined;
    }

    void loadOptions({ vanilla })
      .then((options) => {
        if (!cancelled) {
          setModloaderOptionsForVersion(options);
          setModloaderVersion(null);
        }
      })
      .catch((error: unknown) => {
        if (!cancelled) {
          addNotification(rawMessage(formatError(error)), true);
        }
      });

    return () => {
      cancelled = true;
    };
  }, [addNotification, modloaderType, vanilla]);

  const sanitizedInstanceName = instanceName.replace(/[<>:"/\\|?*]/g, "");
  const canCreate =
    sanitizedInstanceName.length > 0 &&
    vanilla !== null &&
    modloaderType !== null &&
    (modloaderType === noneModloader || modloaderVersion !== null) &&
    activeCreate === null;

  const create = () => {
    if (!canCreate) {
      return;
    }

    const notificationId = addNotification(progressMessage("create.progressPrefix"));
    const updateProgress = makeProgressUpdater(updateNotification, notificationId, "create.progressPrefix");
    const version =
      modloaderType === noneModloader
        ? ([vanilla, null, null] as const)
        : ([vanilla, modloaderType, modloaderVersion] as const);

    const call = globalThis.apiAbortable.create_instance(
      {
        inst_name: sanitizedInstanceName,
        version,
      },
      updateProgress,
    );

    setActiveCreate(call);
    void call.promise
      .then(() => {
        updateNotification(notificationId, {
          message: translatedMessage("common.done"),
          closable: true,
        });
        refreshInstances();
      })
      .catch((error: unknown) => {
        updateNotification(notificationId, {
          message: translatedMessage("create.failed", { error: formatError(error) }),
          closable: true,
        });
      })
      .finally(() => setActiveCreate(null));
  };

  return (
    <div className="page">
      <header className="page-header">
        <h2>{t("create.title")}</h2>
        <div className="create-actions">
          <input
            placeholder={t("create.namePlaceholder")}
            value={instanceName}
            onChange={({ target }) => setInstanceName(target.value.replace(/[<>:"/\\|?*]/g, ""))}
          />
          <button disabled={!canCreate} onClick={create}>
            {t("create.submit")}
          </button>
          <button disabled={!activeCreate} onClick={() => activeCreate?.abort()}>
            {t("common.abort")}
          </button>
        </div>
      </header>

      <div className="selection-grid">
        <SelectionPanel
          title={t("selection.minecraftVersion")}
          onSelect={setVanilla}
          options={vanillaOptions}
          selected={vanilla}
        />
        <SelectionPanel
          title={t("selection.modLoader")}
          onSelect={setModloaderType}
          options={modloaderOptions}
          selected={modloaderType}
        />
        <SelectionPanel
          title={t("selection.modLoaderVersion")}
          onSelect={setModloaderVersion}
          options={modloaderOptionsForVersion}
          selected={modloaderVersion}
        />
      </div>
    </div>
  );
}

function InstanceDetail({
  accounts,
  addNotification,
  updateNotification,
  instance,
}: {
  readonly accounts: Accounts;
  readonly addNotification: (message: NotificationMessage, closable?: boolean) => number;
  readonly updateNotification: (id: number, patch: Partial<Omit<Notification, "id">>) => void;
  readonly instance: string;
}) {
  const { t } = useI18n();
  const [javaRequirement, setJavaRequirement] = useState<JavaRequirement | null>(null);
  const [instanceSettings, setInstanceSettings] = useState<InstanceSettingsProfile | null>(null);
  const [effectiveSettings, setEffectiveSettings] = useState<EffectiveInstanceSettings | null>(null);
  const [modsView, setModsView] = useState<InstanceModsView | null>(null);
  const [activeLaunch, setActiveLaunch] = useState<ReturnType<typeof globalThis.apiAbortable.launch_instance> | null>(null);

  useEffect(() => {
    let cancelled = false;
    setJavaRequirement(null);
    setInstanceSettings(null);
    setEffectiveSettings(null);
    setModsView(null);

    void Promise.all([
      globalThis.api.get_instance_java_requirement({ inst_name: instance }),
      globalThis.api.get_instance_settings({ inst_name: instance }),
      globalThis.api.get_effective_instance_settings({ inst_name: instance }),
      globalThis.api.get_instance_mods({ inst_name: instance }),
    ])
      .then(([requirement, settings, effective, mods]) => {
        if (!cancelled) {
          setJavaRequirement(requirement);
          setInstanceSettings(settings);
          setEffectiveSettings(effective);
          setModsView(mods);
        }
      })
      .catch((error: unknown) => {
        if (!cancelled) {
          addNotification(rawMessage(formatError(error)), true);
        }
      });

    return () => {
      cancelled = true;
    };
  }, [addNotification, instance]);

  const saveInstanceSettings = (profile: InstanceSettingsProfile) => {
    void globalThis.api
      .update_instance_settings({ inst_name: instance, patch: profile })
      .then((settings) => {
        setInstanceSettings(settings);
        return globalThis.api.get_effective_instance_settings({ inst_name: instance });
      })
      .then(setEffectiveSettings)
      .catch((error: unknown) => addNotification(rawMessage(formatError(error)), true));
  };

  const launch = () => {
    if (activeLaunch) {
      return;
    }

    const notificationId = addNotification(progressMessage("instance.launchingPrefix", { instance }));
    const updateProgress = makeProgressUpdater(
      updateNotification,
      notificationId,
      "instance.launchingPrefix",
      { instance },
    );
    const call = globalThis.apiAbortable.launch_instance(
      { inst_name: instance },
      updateProgress,
    );

    setActiveLaunch(call);
    void call.promise
      .then(() => {
        updateNotification(notificationId, {
          message: translatedMessage("instance.launched", { instance }),
          closable: true,
        });
      })
      .catch((error: unknown) => {
        updateNotification(notificationId, {
          message: translatedMessage("instance.launchFailed", { error: formatError(error) }),
          closable: true,
        });
      })
      .finally(() => setActiveLaunch(null));
  };

  return (
    <div className="page">
      <header className="page-header">
        <h2>{instance}</h2>
        <div className="inline-actions">
          <button disabled={activeLaunch !== null} onClick={launch}>
            {t("instance.launch")}
          </button>
          <button disabled={!activeLaunch} onClick={() => activeLaunch?.abort()}>
            {t("common.abort")}
          </button>
        </div>
      </header>
      <section className="detail-panel">
        <h3>{t("instance.java")}</h3>
        {javaRequirement ? (
          <div className="detail-grid">
            <span>{t("instance.component")}</span>
            <strong>{javaRequirement.component}</strong>
            <span>{t("instance.major")}</span>
            <strong>{javaRequirement.majorVersion}</strong>
            <span>{t("instance.fallback")}</span>
            <strong>{javaRequirement.fallback ? t("common.yes") : t("common.no")}</strong>
            <span>{t("settings.effectiveJavaPath")}</span>
            <strong>{effectiveSettings?.javaPath ?? t("settings.managedJava")}</strong>
            <span>{t("settings.effectiveMemory")}</span>
            <strong>{formatEffectiveMemory(effectiveSettings, t)}</strong>
            <span>{t("settings.effectiveAccount")}</span>
            <strong>{formatEffectiveAccount(effectiveSettings, accounts, t)}</strong>
          </div>
        ) : (
          <div className="empty-state">{t("instance.loadingJavaRequirement")}</div>
        )}
      </section>
      {instanceSettings && (
        <ProfileEditor
          accounts={accounts}
          inheritMode
          onSave={saveInstanceSettings}
          profile={instanceSettings}
          title={t("settings.instanceOverrides")}
        />
      )}
      <ModManagerPanel
        addNotification={addNotification}
        instance={instance}
        modsView={modsView}
        onRefresh={setModsView}
        updateNotification={updateNotification}
      />
    </div>
  );
}

function ModManagerPanel({
  addNotification,
  instance,
  modsView,
  onRefresh,
  updateNotification,
}: {
  readonly addNotification: (message: NotificationMessage, closable?: boolean) => number;
  readonly instance: string;
  readonly modsView: InstanceModsView | null;
  readonly onRefresh: (view: InstanceModsView) => void;
  readonly updateNotification: (id: number, patch: Partial<Omit<Notification, "id">>) => void;
}) {
  const { optionLabel, t } = useI18n();
  const [source, setSource] = useState<ModSource>("modrinth");
  const [query, setQuery] = useState("");
  const [results, setResults] = useState<readonly ModSearchResult[]>([]);
  const [plan, setPlan] = useState<ModInstallPlan | null>(null);
  const [busy, setBusy] = useState(false);
  const [activeInstall, setActiveInstall] = useState<ReturnType<typeof globalThis.apiAbortable.install_mod_plan> | null>(null);

  useEffect(() => {
    setResults([]);
    setPlan(null);
  }, [instance]);

  const refresh = () => {
    void globalThis.api
      .get_instance_mods({ inst_name: instance })
      .then(onRefresh)
      .catch((error: unknown) => addNotification(rawMessage(formatError(error)), true));
  };

  const setEnabled = (modId: string, enabled: boolean) => {
    setBusy(true);
    void globalThis.api
      .set_instance_mod_enabled({ inst_name: instance, mod_id: modId, enabled })
      .then(onRefresh)
      .catch((error: unknown) => addNotification(translatedMessage("mods.enableFailed", { error: formatError(error) }), true))
      .finally(() => setBusy(false));
  };

  const search = () => {
    if (!modsView || (source === "curseforge" && !modsView.curseForgeReady)) {
      return;
    }
    setBusy(true);
    setPlan(null);
    void globalThis.api
      .search_mod_projects({ inst_name: instance, source, query, offset: 0 })
      .then(setResults)
      .catch((error: unknown) => addNotification(translatedMessage("mods.searchFailed", { error: formatError(error) }), true))
      .finally(() => setBusy(false));
  };

  const installPlan = (nextPlan: ModInstallPlan) => {
    const notificationId = addNotification(progressMessage("mods.installingPrefix"));
    const updateProgress = makeProgressUpdater(updateNotification, notificationId, "mods.installingPrefix");
    const call = globalThis.apiAbortable.install_mod_plan({ plan: nextPlan }, updateProgress);
    setActiveInstall(call);
    void call.promise
      .then((view) => {
        onRefresh(view);
        setPlan(null);
        updateNotification(notificationId, {
          message: translatedMessage("mods.installed"),
          closable: true,
        });
      })
      .catch((error: unknown) => {
        updateNotification(notificationId, {
          message: translatedMessage("mods.installFailed", { error: formatError(error) }),
          closable: true,
        });
      })
      .finally(() => setActiveInstall((current) => (current?.callId === call.callId ? null : current)));
  };

  const resolveProject = (project: ModSearchResult) => {
    if (!modsView) {
      return;
    }
    setBusy(true);
    void globalThis.api
      .resolve_mod_install({ inst_name: instance, source: project.source, project_id: project.projectId })
      .then((resolved) => {
        if (resolved.errors.length > 0) {
          addNotification(translatedMessage("mods.resolveFailed", { error: resolved.errors.join("; ") }), true);
          return;
        }
        if (modsView.dependencyInstallMode === "auto") {
          installPlan(resolved);
          return;
        }
        setPlan(resolved);
      })
      .catch((error: unknown) => addNotification(translatedMessage("mods.resolveFailed", { error: formatError(error) }), true))
      .finally(() => setBusy(false));
  };

  const importUntracked = (fileName: string, metadata: { readonly name: string; readonly loaders: readonly ModLoaderId[]; readonly minecraftVersions: readonly string[] }) => {
    setBusy(true);
    void globalThis.api
      .import_untracked_mod({ inst_name: instance, file_name: fileName, metadata })
      .then(onRefresh)
      .catch((error: unknown) => addNotification(translatedMessage("mods.importFailed", { error: formatError(error) }), true))
      .finally(() => setBusy(false));
  };

  return (
    <section className="settings-section mod-manager">
      <header className="section-header">
        <div>
          <h3>{t("mods.title")}</h3>
          <span>
            {modsView
              ? t("mods.target", {
                  version: modsView.target.minecraftVersion,
                  loader: optionLabel(modsView.target.loader),
                })
              : t("settings.loading")}
          </span>
        </div>
        <div className="inline-actions">
          <button onClick={refresh}>{t("common.refresh")}</button>
          <button disabled={!activeInstall} onClick={() => activeInstall?.abort()}>
            {t("common.abort")}
          </button>
        </div>
      </header>

      {!modsView ? (
        <div className="empty-state">{t("settings.loading")}</div>
      ) : (
        <>
          <div className="mod-block">
            <h4>{t("mods.selected")}</h4>
            {modsView.selected.length === 0 ? (
              <div className="empty-state">{t("mods.noSelected")}</div>
            ) : (
              <div className="mod-list">
                {modsView.selected.map((entry) => (
                  <ModRow
                    action={
                      <button disabled={busy || Boolean(activeInstall)} onClick={() => setEnabled(entry.mod.id, !entry.enabled)}>
                        {entry.enabled ? t("common.disable") : t("common.enable")}
                      </button>
                    }
                    entry={entry}
                    key={entry.mod.id}
                  />
                ))}
              </div>
            )}
          </div>

          <div className="mod-block">
            <h4>{t("mods.available")}</h4>
            {[...modsView.compatibleTracked, ...modsView.compatibleManual].length === 0 ? (
              <div className="empty-state">{t("mods.noAvailable")}</div>
            ) : (
              <div className="mod-list">
                {[...modsView.compatibleTracked, ...modsView.compatibleManual].map((entry) => (
                  <ModRow
                    action={
                      <button disabled={busy || Boolean(activeInstall)} onClick={() => setEnabled(entry.mod.id, true)}>
                        {t("common.enable")}
                      </button>
                    }
                    entry={entry}
                    key={entry.mod.id}
                  />
                ))}
              </div>
            )}
          </div>

          <div className="mod-block">
            <h4>{t("mods.addFromSource")}</h4>
            <div className="mod-search-row">
              <label>
                <span>{t("mods.source")}</span>
                <select value={source} onChange={({ target }) => setSource(target.value as ModSource)}>
                  <option value="modrinth">{optionLabel("modrinth")}</option>
                  <option value="curseforge">{optionLabel("curseforge")}</option>
                </select>
              </label>
              <label>
                <span>{t("mods.query")}</span>
                <input
                  onChange={({ target }) => setQuery(target.value)}
                  onKeyDown={(event) => {
                    if (event.key === "Enter") {
                      search();
                    }
                  }}
                  placeholder={t("mods.searchPlaceholder")}
                  value={query}
                />
              </label>
              <button disabled={busy || Boolean(activeInstall) || (source === "curseforge" && !modsView.curseForgeReady)} onClick={search}>
                {t("common.search")}
              </button>
              {source === "curseforge" && !modsView.curseForgeReady && (
                <span className="muted">{t("mods.curseForgeDisabled")}</span>
              )}
            </div>
            {results.length > 0 && (
              <div className="mod-list">
                {results.map((result) => (
                  <div className="mod-row" key={`${result.source}:${result.projectId}`}>
                    <div className="mod-main">
                      <strong>{result.title}</strong>
                      <span>{result.description}</span>
                      <span>
                        {optionLabel(result.source)}
                        {result.author ? ` / ${result.author}` : ""} / {t("mods.downloads", { count: result.downloads })}
                      </span>
                    </div>
                    <button disabled={busy || Boolean(activeInstall)} onClick={() => resolveProject(result)}>
                      {t("mods.resolve")}
                    </button>
                  </div>
                ))}
              </div>
            )}
            {plan && (
              <div className="install-plan">
                <div className="section-header">
                  <h4>{t("mods.installPlan")}</h4>
                  <button disabled={Boolean(activeInstall)} onClick={() => installPlan(plan)}>
                    {t("common.install")}
                  </button>
                </div>
                <div className="mod-list">
                  {plan.items.map((item) => (
                    <div className="mod-row" key={item.id}>
                      <div className="mod-main">
                        <strong>{item.projectTitle}</strong>
                        <span>{item.fileName}</span>
                        <span>
                          {item.versionNumber} / {formatList(item.loaders.map(optionLabel))} / {formatList(item.minecraftVersions)}
                        </span>
                        {item.requiredBy.length > 0 && (
                          <span>{t("mods.requiredBy", { names: item.requiredBy.join(", ") })}</span>
                        )}
                      </div>
                      <span className={item.installed ? "runtime-status installed" : "runtime-status"}>
                        {item.installed ? t("java.status.installed") : t("common.install")}
                      </span>
                    </div>
                  ))}
                </div>
              </div>
            )}
          </div>

          <div className="mod-block">
            <h4>{t("mods.untracked")}</h4>
            {modsView.untracked.length === 0 ? (
              <div className="empty-state">{t("mods.noUntracked")}</div>
            ) : (
              <div className="mod-list">
                {modsView.untracked.map((mod) => (
                  <ManualImportRow
                    disabled={busy || Boolean(activeInstall)}
                    key={mod.fileName}
                    mod={mod}
                    onImport={importUntracked}
                    target={modsView.target}
                  />
                ))}
              </div>
            )}
          </div>
        </>
      )}
    </section>
  );
}

function ModRow({
  action,
  entry,
}: {
  readonly action: ReactNode;
  readonly entry: InstanceModEntry;
}) {
  const { optionLabel } = useI18n();
  const mod = entry.mod;
  const source = mod.state === "tracked" ? optionLabel(mod.source) : "Manual";
  return (
    <div className={entry.compatible ? "mod-row" : "mod-row incompatible"}>
      <div className="mod-main">
        <strong>{mod.name}</strong>
        <span>{source} / {mod.filename}</span>
        <span>{formatList(mod.loaders.map(optionLabel))} / {formatList(mod.minecraftVersions)}</span>
      </div>
      {action}
    </div>
  );
}

function ManualImportRow({
  disabled,
  mod,
  onImport,
  target,
}: {
  readonly disabled: boolean;
  readonly mod: UntrackedInstanceMod;
  readonly onImport: (fileName: string, metadata: { readonly name: string; readonly loaders: readonly ModLoaderId[]; readonly minecraftVersions: readonly string[] }) => void;
  readonly target: InstanceModsView["target"];
}) {
  const { optionLabel, t } = useI18n();
  const [name, setName] = useState(() => mod.fileName.replace(/\.jar$/i, ""));
  const [minecraftVersions, setMinecraftVersions] = useState(target.minecraftVersion);
  const [loaders, setLoaders] = useState<string>(target.loader);

  useEffect(() => {
    setName(mod.fileName.replace(/\.jar$/i, ""));
    setMinecraftVersions(target.minecraftVersion);
    setLoaders(target.loader);
  }, [mod.fileName, target.loader, target.minecraftVersion]);

  return (
    <div className="manual-import-row">
      <div className="mod-main">
        <strong>{mod.fileName}</strong>
        <span>
          SHA-1 {mod.sha1}
          {mod.conflict ? ` / ${t("mods.untrackedConflict")}` : ""}
        </span>
      </div>
      <div className="manual-import-grid">
        <label>
          <span>{t("mods.importName")}</span>
          <input value={name} onChange={({ target: input }) => setName(input.value)} />
        </label>
        <label>
          <span>{t("mods.importVersions")}</span>
          <input value={minecraftVersions} onChange={({ target: input }) => setMinecraftVersions(input.value)} />
        </label>
        <label>
          <span>{t("mods.importLoaders")}</span>
          <input value={loaders} onChange={({ target: input }) => setLoaders(input.value)} />
        </label>
        <button
          disabled={disabled || name.trim().length === 0}
          onClick={() =>
            onImport(mod.fileName, {
              name,
              minecraftVersions: splitCsv(minecraftVersions),
              loaders: splitCsv(loaders).map((loader) => loader as ModLoaderId),
            })
          }
          title={`${optionLabel(target.loader)} / ${target.minecraftVersion}`}
        >
          {t("mods.importSubmit")}
        </button>
      </div>
    </div>
  );
}

function AccountsPage({
  accounts,
  addNotification,
  refreshAccounts,
}: {
  readonly accounts: Accounts;
  readonly addNotification: (message: NotificationMessage, closable?: boolean) => number;
  readonly refreshAccounts: () => void;
}) {
  const { t } = useI18n();
  const remove = (id: string) => {
    void globalThis.api
      .remove_account({ id })
      .then(refreshAccounts)
      .catch((error: unknown) => addNotification(rawMessage(formatError(error)), true));
  };

  const openAuth = () => {
    void globalThis.api
      .open_auth_webpage()
      .catch((error: unknown) => addNotification(rawMessage(formatError(error)), true));
  };

  return (
    <div className="page">
      <header className="page-header">
        <h2>{t("accounts.title")}</h2>
        <div className="inline-actions">
          <button onClick={openAuth}>{t("common.add")}</button>
          <button onClick={refreshAccounts}>{t("common.refresh")}</button>
        </div>
      </header>
      <AccountsList accounts={accounts} onRemove={remove} />
    </div>
  );
}

function SettingsPage({
  accounts,
  addNotification,
}: {
  readonly accounts: Accounts;
  readonly addNotification: (message: NotificationMessage, closable?: boolean) => number;
}) {
  const { locale, setLocale, t } = useI18n();
  const [settings, setSettings] = useState<LauncherSettings | null>(null);
  const [mirrorMode, setMirrorMode] = useState<"official" | "custom">("official");
  const [customBaseUrl, setCustomBaseUrl] = useState("");
  const [curseForgeApiKey, setCurseForgeApiKey] = useState("");
  const [dependencyInstallMode, setDependencyInstallMode] = useState<"preview" | "auto">("preview");

  const refresh = useCallback(() => {
    void globalThis.api
      .get_launcher_settings()
      .then((nextSettings) => {
        setSettings(nextSettings);
        setMirrorMode(nextSettings.downloadMirror.mode);
        setCustomBaseUrl(nextSettings.downloadMirror.customBaseUrl ?? "");
        setCurseForgeApiKey(nextSettings.modManager.curseForgeApiKey ?? "");
        setDependencyInstallMode(nextSettings.modManager.dependencyInstallMode);
      })
      .catch((error: unknown) => addNotification(rawMessage(formatError(error)), true));
  }, [addNotification]);

  useEffect(() => {
    refresh();
  }, [refresh]);

  const saveMirror = () => {
    void globalThis.api
      .update_launcher_settings({
        patch: {
          downloadMirror: {
            mode: mirrorMode,
            customBaseUrl,
          },
        },
      })
      .then((nextSettings) => {
        setSettings(nextSettings);
        setMirrorMode(nextSettings.downloadMirror.mode);
        setCustomBaseUrl(nextSettings.downloadMirror.customBaseUrl ?? "");
      })
      .catch((error: unknown) => addNotification(rawMessage(formatError(error)), true));
  };

  const saveModManager = () => {
    void globalThis.api
      .update_launcher_settings({
        patch: {
          modManager: {
            curseForgeApiKey,
            dependencyInstallMode,
          },
        },
      })
      .then((nextSettings) => {
        setSettings(nextSettings);
        setCurseForgeApiKey(nextSettings.modManager.curseForgeApiKey ?? "");
        setDependencyInstallMode(nextSettings.modManager.dependencyInstallMode);
      })
      .catch((error: unknown) => addNotification(rawMessage(formatError(error)), true));
  };

  const saveDefaultProfile = (profile: InstanceSettingsProfile) => {
    void globalThis.api
      .update_launcher_settings({ patch: { defaultInstance: profile } })
      .then(setSettings)
      .catch((error: unknown) => addNotification(rawMessage(formatError(error)), true));
  };

  return (
    <div className="page">
      <header className="page-header">
        <h2>{t("settings.title")}</h2>
        <button onClick={refresh}>{t("common.refresh")}</button>
      </header>

      <section className="settings-section">
        <h3>{t("settings.launcher")}</h3>
        <div className="settings-grid">
          <label>
            <span>{t("language.label")}</span>
            <select value={locale} onChange={({ target }) => setLocale(target.value as LocaleId)}>
              {localeOptions.map((option) => (
                <option key={option.id} value={option.id}>
                  {t(option.labelKey)}
                </option>
              ))}
            </select>
          </label>
          <label>
            <span>{t("settings.mirrorMode")}</span>
            <select
              value={mirrorMode}
              onChange={({ target }) => setMirrorMode(target.value === "custom" ? "custom" : "official")}
            >
              <option value="official">{t("settings.mirror.official")}</option>
              <option value="custom">{t("settings.mirror.custom")}</option>
            </select>
          </label>
          <label>
            <span>{t("settings.customMirrorBaseUrl")}</span>
            <input
              disabled={mirrorMode !== "custom"}
              onChange={({ target }) => setCustomBaseUrl(target.value)}
              placeholder={t("settings.customMirrorPlaceholder")}
              value={customBaseUrl}
            />
          </label>
        </div>
        <div className="inline-actions">
          <button disabled={!settings} onClick={saveMirror}>{t("settings.saveMirror")}</button>
        </div>
      </section>

      <section className="settings-section">
        <h3>{t("settings.modManager")}</h3>
        <div className="settings-grid">
          <label>
            <span>{t("settings.curseForgeApiKey")}</span>
            <input
              onChange={({ target }) => setCurseForgeApiKey(target.value)}
              placeholder={t("settings.curseForgeApiKeyPlaceholder")}
              type="password"
              value={curseForgeApiKey}
            />
          </label>
          <label>
            <span>{t("settings.dependencyInstallMode")}</span>
            <select
              value={dependencyInstallMode}
              onChange={({ target }) => setDependencyInstallMode(target.value === "auto" ? "auto" : "preview")}
            >
              <option value="preview">{t("settings.dependencyMode.preview")}</option>
              <option value="auto">{t("settings.dependencyMode.auto")}</option>
            </select>
          </label>
        </div>
        <div className="inline-actions">
          <button disabled={!settings} onClick={saveModManager}>{t("settings.saveModManager")}</button>
        </div>
      </section>

      {settings ? (
        <ProfileEditor
          accounts={accounts}
          onSave={saveDefaultProfile}
          profile={settings.defaultInstance}
          title={t("settings.defaultProfile")}
        />
      ) : (
        <div className="empty-state">{t("settings.loading")}</div>
      )}
    </div>
  );
}

function JavaPage({
  addNotification,
  updateNotification,
}: {
  readonly addNotification: (message: NotificationMessage, closable?: boolean) => number;
  readonly updateNotification: (id: number, patch: Partial<Omit<Notification, "id">>) => void;
}) {
  const { t } = useI18n();
  const [runtimes, setRuntimes] = useState<JavaRuntime[]>([]);
  const [loading, setLoading] = useState(false);
  const [activeInstall, setActiveInstall] = useState<{
    readonly component: string;
    readonly call: ReturnType<typeof globalThis.apiAbortable.ensure_java_runtime>;
  } | null>(null);

  const refresh = useCallback(() => {
    setLoading(true);
    void globalThis.api
      .list_java_runtimes()
      .then(setRuntimes)
      .catch((error: unknown) => addNotification(rawMessage(formatError(error)), true))
      .finally(() => setLoading(false));
  }, [addNotification]);

  useEffect(() => {
    refresh();
  }, [refresh]);

  const install = (runtime: JavaRuntime) => {
    if (activeInstall) {
      return;
    }

    const prefixValues = { component: runtime.component };
    const notificationId = addNotification(progressMessage("java.installingPrefix", prefixValues));
    const updateProgress = makeProgressUpdater(
      updateNotification,
      notificationId,
      "java.installingPrefix",
      prefixValues,
    );
    const call = globalThis.apiAbortable.ensure_java_runtime(
      {
        component: runtime.component,
        majorVersion: runtime.majorVersion,
      },
      updateProgress,
    );

    setActiveInstall({ component: runtime.component, call });
    void call.promise
      .then(() => {
        updateNotification(notificationId, {
          message: translatedMessage("java.installedRuntime", { component: runtime.component }),
          closable: true,
        });
        refresh();
      })
      .catch((error: unknown) => {
        updateNotification(notificationId, {
          message: translatedMessage("java.installFailed", { error: formatError(error) }),
          closable: true,
        });
      })
      .finally(() => {
        setActiveInstall((current) => (current?.call.callId === call.callId ? null : current));
      });
  };

  const remove = (runtime: JavaRuntime) => {
    if (activeInstall) {
      return;
    }

    void globalThis.api
      .delete_java_runtime({ component: runtime.component })
      .then(refresh)
      .catch((error: unknown) => addNotification(rawMessage(formatError(error)), true));
  };

  return (
    <div className="page">
      <header className="page-header">
        <h2>{t("java.title")}</h2>
        <div className="inline-actions">
          <button disabled={loading} onClick={refresh}>
            {t("common.refresh")}
          </button>
          <button disabled={!activeInstall} onClick={() => activeInstall?.call.abort()}>
            {t("common.abort")}
          </button>
        </div>
      </header>

      <div className="runtime-list">
        {runtimes.length === 0 && (
          <div className="empty-state">
            {loading ? t("java.loadingRuntimes") : t("java.noRuntimes")}
          </div>
        )}
        {runtimes.map((runtime) => {
          const busy = activeInstall !== null;
          const installing = activeInstall?.component === runtime.component;
          return (
            <div className="runtime-row" key={runtime.component}>
              <div className="runtime-main">
                <strong>{runtime.component}</strong>
                <span>
                  {t("java.runtimeVersion", {
                    major: runtime.majorVersion ?? "?",
                    version: runtime.versionName ?? t("common.unknown"),
                  })}
                </span>
                <code>{runtime.executablePath}</code>
              </div>
              <span className={runtime.installed ? "runtime-status installed" : "runtime-status"}>
                {installing
                  ? t("java.status.installing")
                  : runtime.installed
                    ? t("java.status.installed")
                    : t("java.status.missing")}
              </span>
              <div className="inline-actions">
                <button disabled={busy} onClick={() => install(runtime)}>
                  {t("java.installRepair")}
                </button>
                <button disabled={busy || !runtime.installed} onClick={() => remove(runtime)}>
                  {t("common.delete")}
                </button>
              </div>
            </div>
          );
        })}
      </div>
    </div>
  );
}

type ProfileDraft = {
  readonly javaPath: string;
  readonly minMemoryMb: string;
  readonly maxMemoryMb: string;
  readonly selectedAccountId: string;
};

function ProfileEditor({
  accounts,
  inheritMode = false,
  onSave,
  profile,
  title,
}: {
  readonly accounts: Accounts;
  readonly inheritMode?: boolean;
  readonly onSave: (profile: InstanceSettingsProfile) => void;
  readonly profile: InstanceSettingsProfile;
  readonly title: string;
}) {
  const { t } = useI18n();
  const [draft, setDraft] = useState<ProfileDraft>(() => profileToDraft(profile));

  useEffect(() => {
    setDraft(profileToDraft(profile));
  }, [profile]);

  const updateDraft = (patch: Partial<ProfileDraft>) => {
    setDraft((current) => ({ ...current, ...patch }));
  };

  return (
    <section className="settings-section">
      <h3>{title}</h3>
      <div className="settings-grid">
        <label>
          <span>{t("settings.javaPath")}</span>
          <input
            onChange={({ target }) => updateDraft({ javaPath: target.value })}
            placeholder={inheritMode ? t("settings.useDefault") : t("settings.managedJava")}
            value={draft.javaPath}
          />
        </label>
        <label>
          <span>{t("settings.minMemoryMb")}</span>
          <input
            min="1"
            onChange={({ target }) => updateDraft({ minMemoryMb: target.value })}
            placeholder={inheritMode ? t("settings.useDefault") : t("settings.minecraftDefault")}
            type="number"
            value={draft.minMemoryMb}
          />
        </label>
        <label>
          <span>{t("settings.maxMemoryMb")}</span>
          <input
            min="1"
            onChange={({ target }) => updateDraft({ maxMemoryMb: target.value })}
            placeholder={inheritMode ? t("settings.useDefault") : t("settings.minecraftDefault")}
            type="number"
            value={draft.maxMemoryMb}
          />
        </label>
        <label>
          <span>{t("settings.selectedAccount")}</span>
          <select
            onChange={({ target }) => updateDraft({ selectedAccountId: target.value })}
            value={draft.selectedAccountId}
          >
            <option value="">{inheritMode ? t("settings.useDefault") : t("settings.noAccount")}</option>
            {Object.entries(accounts).map(([id, account]) => (
              <option key={id} value={id}>
                {account.minecraft.username}
              </option>
            ))}
          </select>
        </label>
      </div>
      <div className="inline-actions">
        <button onClick={() => onSave(draftToProfile(draft))}>{t("settings.saveProfile")}</button>
      </div>
    </section>
  );
}

function AccountsList({
  accounts,
  onRemove,
  onSelect,
  selectedAccount,
}: {
  readonly accounts: Accounts;
  readonly onRemove?: (id: string) => void;
  readonly onSelect?: (id: string) => void;
  readonly selectedAccount?: string | null;
}) {
  const { t } = useI18n();
  const entries = Object.entries(accounts);

  if (entries.length === 0) {
    return <div className="empty-state">{t("accounts.noAccounts")}</div>;
  }

  return (
    <div className="account-list">
      {entries.map(([id, account]) => (
        <div className="account-row" key={id}>
          {onSelect ? (
            <button
              className={selectedAccount === id ? "selected" : ""}
              onClick={() => onSelect(id)}
            >
              {account.minecraft.username}
            </button>
          ) : (
            <strong>{account.minecraft.username}</strong>
          )}
          {onRemove && <button onClick={() => onRemove(id)}>{t("common.remove")}</button>}
        </div>
      ))}
    </div>
  );
}

function SelectionPanel({
  onSelect,
  options,
  selected,
  title,
}: {
  readonly onSelect: (id: string) => void;
  readonly options: SelectionOptions | null;
  readonly selected: string | null;
  readonly title: string;
}) {
  const { optionLabel, t } = useI18n();
  const [selectedFilters, setSelectedFilters] = useState<string[]>([]);

  useEffect(() => {
    setSelectedFilters([...(options?.initial_filter_options ?? [])]);
  }, [options]);

  const candidates = options?.candidates ?? [];
  const filteredCandidates =
    selectedFilters.length > 0
      ? candidates.filter((candidate) => selectedFilters.includes(candidate.type))
      : candidates;

  return (
    <section className="selection-panel">
      <header>
        <h3>{title}</h3>
        <span>{t("selection.selected", { value: selected ? optionLabel(selected) : t("common.none") })}</span>
      </header>
      {options && options.filter_options.length > 0 && (
        <div className="filter-row">
          <span>{t("selection.filters")}</span>
          {options.filter_options.map((filter) => (
            <button
              className={selectedFilters.includes(filter) ? "selected" : ""}
              key={filter}
              onClick={() =>
                setSelectedFilters((current) =>
                  current.includes(filter)
                    ? current.filter((candidate) => candidate !== filter)
                    : [...current, filter],
                )
              }
            >
              {optionLabel(filter)}
            </button>
          ))}
        </div>
      )}
      <div className="selection-list">
        {filteredCandidates.map((candidate) => (
          <button
            className={selected === candidate.id ? "selected" : ""}
            key={candidate.id}
            onClick={() => onSelect(candidate.id)}
          >
            {optionLabel(candidate.id)}
          </button>
        ))}
      </div>
    </section>
  );
}

function profileToDraft(profile: InstanceSettingsProfile): ProfileDraft {
  return {
    javaPath: profile.javaPath ?? "",
    minMemoryMb: profile.minMemoryMb === null ? "" : String(profile.minMemoryMb),
    maxMemoryMb: profile.maxMemoryMb === null ? "" : String(profile.maxMemoryMb),
    selectedAccountId: profile.selectedAccountId ?? "",
  };
}

function draftToProfile(draft: ProfileDraft): InstanceSettingsProfile {
  return {
    javaPath: emptyToNull(draft.javaPath),
    minMemoryMb: emptyToNumberOrNull(draft.minMemoryMb),
    maxMemoryMb: emptyToNumberOrNull(draft.maxMemoryMb),
    selectedAccountId: emptyToNull(draft.selectedAccountId),
  };
}

function emptyToNull(value: string): string | null {
  const trimmed = value.trim();
  return trimmed.length > 0 ? trimmed : null;
}

function emptyToNumberOrNull(value: string): number | null {
  const trimmed = value.trim();
  return trimmed.length > 0 ? Number(trimmed) : null;
}

function formatList(values: readonly string[]): string {
  return values.length > 0 ? values.join(", ") : "-";
}

function splitCsv(value: string): string[] {
  return value
    .split(",")
    .map((part) => part.trim())
    .filter((part) => part.length > 0);
}

function formatEffectiveMemory(settings: EffectiveInstanceSettings | null, t: Translate): string {
  if (!settings) {
    return t("common.unknown");
  }

  if (settings.minMemoryMb === null && settings.maxMemoryMb === null) {
    return t("settings.minecraftDefault");
  }

  if (settings.minMemoryMb !== null && settings.maxMemoryMb !== null) {
    return t("settings.memoryRange", {
      min: settings.minMemoryMb,
      max: settings.maxMemoryMb,
    });
  }

  if (settings.minMemoryMb !== null) {
    return t("settings.memoryMinOnly", { min: settings.minMemoryMb });
  }

  return t("settings.memoryMaxOnly", { max: settings.maxMemoryMb ?? "" });
}

function formatEffectiveAccount(
  settings: EffectiveInstanceSettings | null,
  accounts: Accounts,
  t: Translate,
): string {
  if (!settings) {
    return t("common.unknown");
  }
  // Mirrors launch_instance: with no account selected, the first stored account is used.
  const accountId = settings.selectedAccountId ?? Object.keys(accounts)[0];
  if (!accountId) {
    return t("settings.noAccount");
  }
  return accounts[accountId]?.minecraft.username ?? accountId;
}

function rawMessage(text: string): NotificationMessage {
  return { type: "raw", text };
}

function translatedMessage(key: MessageKey, values?: MessageValues): NotificationMessage {
  return { type: "translated", key, values };
}

function progressMessage(
  prefixKey: MessageKey,
  prefixValues: MessageValues = {},
  stageKey: ProgressStageKey = "preparing",
  stageValues: MessageValues = {},
  counts?: readonly [finished: number, total: number],
): NotificationMessage {
  return {
    type: "progress",
    prefixKey,
    prefixValues,
    stageKey,
    stageValues,
    counts,
  };
}

function formatNotificationMessage(message: NotificationMessage, t: Translate): string {
  if (message.type === "raw") {
    return message.text;
  }

  if (message.type === "translated") {
    return t(message.key, message.values);
  }

  const prefix = t(message.prefixKey, message.prefixValues);
  const stage = t(progressStageMessageKey(message.stageKey), message.stageValues);
  if (!message.counts) {
    return t("progress.stageMessage", { prefix, stage });
  }

  return t("progress.countMessage", {
    prefix,
    stage,
    finished: message.counts[0],
    total: message.counts[1],
  });
}

function progressStageMessageKey(stageKey: ProgressStageKey): MessageKey {
  if (stageKey === "preparing") {
    return "progress.preparing";
  }
  if (stageKey === "java") {
    return "progress.stage.java";
  }
  if (stageKey === "resources") {
    return "progress.stage.resources";
  }
  if (stageKey === "launch") {
    return "progress.stage.launch";
  }
  if (stageKey === "neoforgeInstaller") {
    return "progress.stage.neoforgeInstaller";
  }
  if (stageKey === "mods") {
    return "progress.stage.mods";
  }
  return "progress.stage.javaRuntime";
}

function makeProgressUpdater(
  updateNotification: (id: number, patch: Partial<Omit<Notification, "id">>) => void,
  notificationId: number,
  prefixKey: MessageKey,
  prefixValues: MessageValues = {},
): (message: ProgressMessage) => void {
  let stageKey: ProgressStageKey = "preparing";
  let stageValues: MessageValues = {};
  return ([type, content]) => {
    if (type === "stage") {
      updateNotification(notificationId, {
        message: progressMessage(prefixKey, prefixValues, content.key, content.values),
      });
      stageKey = content.key;
      stageValues = content.values ?? {};
      return;
    }

    updateNotification(notificationId, {
      message: progressMessage(prefixKey, prefixValues, stageKey, stageValues, content),
    });
  };
}

function LanguageSelector() {
  const { locale, setLocale, t } = useI18n();

  return (
    <label className="language-selector">
      <span>{t("language.label")}</span>
      <select
        value={locale}
        onChange={({ target }) => setLocale(target.value as LocaleId)}
      >
        {localeOptions.map((option) => (
          <option key={option.id} value={option.id}>
            {t(option.labelKey)}
          </option>
        ))}
      </select>
    </label>
  );
}

function EmptyPanel({ detail, title }: { readonly detail: string; readonly title: string }) {
  return (
    <div className="empty-page">
      <h2>{title}</h2>
      <p>{detail}</p>
    </div>
  );
}

function hasGeneratedApi(): boolean {
  return typeof globalThis.api !== "undefined" && typeof globalThis.apiAbortable !== "undefined";
}

function formatError(error: unknown): string {
  return error instanceof Error ? error.message : String(error);
}
