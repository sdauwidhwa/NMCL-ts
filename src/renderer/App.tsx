import { useCallback, useEffect, useMemo, useRef, useState } from "react";

type SelectionOptions = Awaited<ReturnType<typeof globalThis.api.list_vanilla>>;
type Accounts = Awaited<ReturnType<typeof globalThis.api.get_accounts>>;
type Account = Accounts[string];
type Notification = {
  readonly id: number;
  readonly message: string;
  readonly closable?: boolean;
};

type View =
  | { readonly name: "welcome" }
  | { readonly name: "create" }
  | { readonly name: "accounts" }
  | { readonly name: "instance"; readonly instance: string };

const noneModloader = "None";
const fabricsModloader = "Fabrics";
const modloaderOptions: SelectionOptions = {
  candidates: [
    { id: noneModloader, type: "" },
    { id: fabricsModloader, type: "" },
  ],
  filter_options: [],
  initial_filter_options: [],
};

let nextNotificationId = 1;

export function App() {
  const [apiReady, setApiReady] = useState(hasGeneratedApi);
  const [instances, setInstances] = useState<string[]>([]);
  const [accounts, setAccounts] = useState<Accounts>({});
  const [view, setView] = useState<View>({ name: "welcome" });
  const [sidebarWidth, setSidebarWidth] = useState(260);
  const [notifications, setNotifications] = useState<Notification[]>([]);
  const accountWatcherAbort = useRef<(() => void) | null>(null);
  const resizing = useRef(false);

  const addNotification = useCallback((message: string, closable = false): number => {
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
      addNotification(formatError(error), true);
    });
  }, [addNotification]);

  const refreshAccounts = useCallback(() => {
    if (!hasGeneratedApi()) {
      return;
    }

    void globalThis.api.get_accounts().then(setAccounts).catch((error: unknown) => {
      addNotification(formatError(error), true);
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
      return <EmptyPanel title="NMCL" detail="Electron preload is not connected." />;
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

    if (view.name === "instance") {
      return (
        <InstanceDetail
          accounts={accounts}
          addNotification={addNotification}
          instance={view.instance}
        />
      );
    }

    return <EmptyPanel title="Minecraft Launcher" detail={`${instances.length} instance(s)`} />;
  })();

  return (
    <main className="app-root">
      <aside className="sidebar" style={{ width: sidebarWidth }}>
        <header className="sidebar-header">
          <h1>Minecraft Launcher</h1>
          <div className={apiReady ? "connection ready" : "connection"} />
        </header>

        <div className="sidebar-actions">
          <button disabled={!apiReady} onClick={() => setView({ name: "create" })}>
            New Instance
          </button>
          <button disabled={!apiReady} onClick={refreshInstances}>
            Refresh Instances
          </button>
        </div>

        <div className="nav-label">Instances</div>
        <nav className="instance-list">
          {instances.length === 0 && <div className="nav-empty">No instances</div>}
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
          <button disabled={!apiReady} onClick={() => setView({ name: "accounts" })}>
            Accounts
          </button>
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
            <span>{notification.message}</span>
            {notification.closable && (
              <button onClick={() => removeNotification(notification.id)}>Close</button>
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
  readonly addNotification: (message: string, closable?: boolean) => number;
  readonly updateNotification: (id: number, patch: Partial<Omit<Notification, "id">>) => void;
  readonly refreshInstances: () => void;
}) {
  const [instanceName, setInstanceName] = useState("");
  const [vanillaOptions, setVanillaOptions] = useState<SelectionOptions | null>(null);
  const [vanilla, setVanilla] = useState<string | null>(null);
  const [modloaderType, setModloaderType] = useState<string | null>(null);
  const [modloaderOptionsForVersion, setModloaderOptionsForVersion] = useState<SelectionOptions | null>(null);
  const [modloaderVersion, setModloaderVersion] = useState<string | null>(null);
  const [activeCreate, setActiveCreate] = useState<ReturnType<typeof globalThis.apiAbortable.create_instance> | null>(null);

  useEffect(() => {
    void globalThis.api.list_vanilla().then(setVanillaOptions).catch((error: unknown) => {
      addNotification(formatError(error), true);
    });
  }, [addNotification]);

  useEffect(() => {
    let cancelled = false;

    if (modloaderType !== fabricsModloader || !vanilla) {
      setModloaderOptionsForVersion(null);
      setModloaderVersion(null);
      return undefined;
    }

    void globalThis.api
      .list_fabrics({ vanilla })
      .then((options) => {
        if (!cancelled) {
          setModloaderOptionsForVersion(options);
        }
      })
      .catch((error: unknown) => {
        if (!cancelled) {
          addNotification(formatError(error), true);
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

    const notificationId = addNotification("Downloading 0/0");
    const version =
      modloaderType === noneModloader
        ? ([vanilla, null, null] as const)
        : ([vanilla, modloaderType, modloaderVersion] as const);

    const call = globalThis.apiAbortable.create_instance(
      {
        inst_name: sanitizedInstanceName,
        version,
      },
      ([type, content]) => {
        if (type === "counts") {
          updateNotification(notificationId, {
            message: `Downloading ${content[0]}/${content[1]}`,
          });
        }
      },
    );

    setActiveCreate(call);
    void call.promise
      .then(() => {
        updateNotification(notificationId, {
          message: "Done",
          closable: true,
        });
        refreshInstances();
      })
      .catch((error: unknown) => {
        updateNotification(notificationId, {
          message: `Instance creation failed. ${formatError(error)}`,
          closable: true,
        });
      })
      .finally(() => setActiveCreate(null));
  };

  return (
    <div className="page">
      <header className="page-header">
        <h2>Instance Creation</h2>
        <div className="create-actions">
          <input
            placeholder="New instance name"
            value={instanceName}
            onChange={({ target }) => setInstanceName(target.value.replace(/[<>:"/\\|?*]/g, ""))}
          />
          <button disabled={!canCreate} onClick={create}>
            Create Instance
          </button>
          <button disabled={!activeCreate} onClick={() => activeCreate?.abort()}>
            Abort
          </button>
        </div>
      </header>

      <div className="selection-grid">
        <SelectionPanel
          title="Minecraft Version"
          onSelect={setVanilla}
          options={vanillaOptions}
          selected={vanilla}
        />
        <SelectionPanel
          title="Mod Loader"
          onSelect={setModloaderType}
          options={modloaderOptions}
          selected={modloaderType}
        />
        <SelectionPanel
          title="Mod Loader Version"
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
  instance,
}: {
  readonly accounts: Accounts;
  readonly addNotification: (message: string, closable?: boolean) => number;
  readonly instance: string;
}) {
  const accountEntries = useMemo(() => Object.entries(accounts), [accounts]);
  const [selectedAccount, setSelectedAccount] = useState<string | null>(null);

  useEffect(() => {
    if (!selectedAccount && accountEntries.length > 0) {
      setSelectedAccount(accountEntries[0][0]);
    }
  }, [accountEntries, selectedAccount]);

  const launch = () => {
    void globalThis.api
      .launch_instance({
        inst_name: instance,
        selected_account: selectedAccount,
      })
      .then(() => addNotification(`Launching ${instance}`, true))
      .catch((error: unknown) => addNotification(formatError(error), true));
  };

  return (
    <div className="page">
      <header className="page-header">
        <h2>{instance}</h2>
        <button onClick={launch}>Launch</button>
      </header>
      <AccountsList
        accounts={accounts}
        onSelect={setSelectedAccount}
        selectedAccount={selectedAccount}
      />
    </div>
  );
}

function AccountsPage({
  accounts,
  addNotification,
  refreshAccounts,
}: {
  readonly accounts: Accounts;
  readonly addNotification: (message: string, closable?: boolean) => number;
  readonly refreshAccounts: () => void;
}) {
  const remove = (id: string) => {
    void globalThis.api
      .remove_account({ id })
      .then(refreshAccounts)
      .catch((error: unknown) => addNotification(formatError(error), true));
  };

  const openAuth = () => {
    void globalThis.api
      .open_auth_webpage()
      .catch((error: unknown) => addNotification(formatError(error), true));
  };

  return (
    <div className="page">
      <header className="page-header">
        <h2>Manage Accounts</h2>
        <div className="inline-actions">
          <button onClick={openAuth}>Add</button>
          <button onClick={refreshAccounts}>Refresh</button>
        </div>
      </header>
      <AccountsList accounts={accounts} onRemove={remove} />
    </div>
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
  const entries = Object.entries(accounts);

  if (entries.length === 0) {
    return <div className="empty-state">No accounts</div>;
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
          {onRemove && <button onClick={() => onRemove(id)}>Remove</button>}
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
        <span>Selected {selected ?? "None"}</span>
      </header>
      {options && options.filter_options.length > 0 && (
        <div className="filter-row">
          <span>Filters:</span>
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
              {filter}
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
            {candidate.id}
          </button>
        ))}
      </div>
    </section>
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
