import http from "node:http";
import querystring from "node:querystring";
import url from "node:url";

import open from "open";

import { fetchJson } from "../utils/common.js";
import {
  mcAccountFile,
  type MinecraftAccountTokens,
  type StoredAccount,
} from "./account-store.js";

const NMCL_MICROSOFT_ENTRA_APP_ID = "b0f8ad58-6580-4286-99e6-b3904832aa54";
const HOST = "localhost";
const PORT_RANGE_START = 25566;
const PORT_RANGE_END = 25569;

type AccountRefreshMessage = {
  readonly type: "ready" | "account_refresh";
};

type MicrosoftCredential =
  | {
      readonly code: string;
      readonly grant_type: "authorization_code";
    }
  | {
      readonly refresh_token: string;
      readonly grant_type: "refresh_token";
    };

type MicrosoftTokenResponse = {
  readonly access_token: string;
  readonly refresh_token: string;
};

type XboxLiveResponse = {
  readonly Token: string;
};

type XstsResponse = {
  readonly Token: string;
  readonly DisplayClaims: {
    readonly xui: Array<{ readonly uhs: string }>;
  };
};

type MinecraftAuthResponse = {
  readonly access_token: string;
  readonly expires_in: number;
};

type MinecraftProfileResponse = {
  readonly id: string;
  readonly name: string;
};

const accountRefreshWatchers = new Set<(message: AccountRefreshMessage) => void>();
let authServerPromise: Promise<{ readonly redirectUrl: string }> | null = null;

/**
 * @ipcApi
 * @parallel true
 */
export async function get_accounts(): Promise<Record<string, StoredAccount>> {
  const data = await mcAccountFile.get();
  return data.accounts;
}

export async function addAccount(account: StoredAccount): Promise<void> {
  const data = await mcAccountFile.get();
  const id = `a-${data.next}`;
  data.accounts[id] = account;
  data.next += 1;
  await writeAccountsFile(data);
}

export async function updateAccount(id: string, account: StoredAccount): Promise<void> {
  const data = await mcAccountFile.get();
  if (!data.accounts[id]) {
    throw new Error(`Account with id ${id} not found`);
  }

  data.accounts[id] = {
    ...data.accounts[id],
    ...account,
  };

  await writeAccountsFile(data);
}

async function removeAccount(id: string): Promise<void> {
  const data = await mcAccountFile.get();
  if (!data.accounts[id]) {
    throw new Error(`Account with id ${id} not found`);
  }

  delete data.accounts[id];
  await writeAccountsFile(data);
}

/**
 * @ipcApi
 * @parallel true
 */
export async function remove_account(theOnlyArg: { readonly id: string }): Promise<void> {
  return removeAccount(theOnlyArg.id);
}

/**
 * @ipcApi
 * @parallel true
 */
export async function open_auth_webpage(): Promise<void> {
  const { redirectUrl } = await ensureAuthServer();
  const authUrl = `https://login.live.com/oauth20_authorize.srf?${querystring.stringify({
    client_id: NMCL_MICROSOFT_ENTRA_APP_ID,
    response_type: "code",
    redirect_uri: redirectUrl,
    prompt: "select_account",
    scope: "XboxLive.signin offline_access",
  })}`;

  await open(authUrl);
}

export async function useAccount(id: string | null | undefined): Promise<MinecraftAccountTokens | null> {
  if (!id) {
    return null;
  }

  const accounts = await get_accounts();
  const account = accounts[id];
  if (!account) {
    throw new Error(`Account with id ${id} not found`);
  }

  if (account.minecraft.expires_on < Math.floor(Date.now() / 1000) + 600) {
    const newAccount = await exchangeTokens({
      refresh_token: account.microsoft.refresh_token,
      grant_type: "refresh_token",
    });
    await updateAccount(id, newAccount);
    return newAccount.minecraft;
  }

  return account.minecraft;
}

/**
 * @ipcApi
 * @ipcEvent
 * @parallel true
 */
export async function watch_account_refresh(
  onProgress: (message: AccountRefreshMessage) => void,
  abortSignal: AbortSignal,
): Promise<void> {
  accountRefreshWatchers.add(onProgress);
  onProgress({ type: "ready" });

  try {
    await waitForAbort(abortSignal);
  } finally {
    accountRefreshWatchers.delete(onProgress);
  }
}

async function writeAccountsFile(data: Awaited<ReturnType<typeof mcAccountFile.get>>): Promise<void> {
  await mcAccountFile.setAndFlush(data);
  notifyAccountRefresh();
}

function notifyAccountRefresh(): void {
  for (const watcher of accountRefreshWatchers) {
    watcher({ type: "account_refresh" });
  }
}

async function ensureAuthServer(): Promise<{ readonly redirectUrl: string }> {
  authServerPromise ??= startCodeReceiverServer().then((port) => ({
    redirectUrl: `http://${HOST}:${port}/auth-redirect`,
  }));
  return authServerPromise;
}

async function startCodeReceiverServer(): Promise<number> {
  for (let port = PORT_RANGE_START; port <= PORT_RANGE_END; port += 1) {
    try {
      return await listenOnPort(port);
    } catch (error) {
      if (isNodeError(error) && error.code === "EADDRINUSE" && port < PORT_RANGE_END) {
        continue;
      }
      throw error;
    }
  }

  throw new Error("No available ports in range.");
}

function listenOnPort(port: number): Promise<number> {
  const server = http.createServer((request, response) => {
    void handleAuthRequest(request, response);
  });

  return new Promise((resolve, reject) => {
    server.once("error", reject);
    server.listen(port, HOST, () => {
      server.off("error", reject);
      resolve(port);
    });
  });
}

async function handleAuthRequest(
  request: http.IncomingMessage,
  response: http.ServerResponse,
): Promise<void> {
  const parsed = url.parse(request.url ?? "", true);

  if (request.method === "GET" && parsed.pathname === "/auth-redirect" && typeof parsed.query.code === "string") {
    response.setHeader("Content-Type", "text/plain");
    response.end("We have received your auth code.\nReady to proceed.");
    await uponCodeReceived(parsed.query.code);
    return;
  }

  response.statusCode = 500;
  response.setHeader("Content-Type", "text/plain");
  response.end("Hello from NMCL!\nBut I am afraid something went wrong.");
}

async function uponCodeReceived(code: string): Promise<void> {
  await addAccount(
    await exchangeTokens({
      code,
      grant_type: "authorization_code",
    }),
  );
}

async function exchangeTokens(msCredentials: MicrosoftCredential): Promise<StoredAccount> {
  const { redirectUrl } = await ensureAuthServer();
  const localFetchJson = async <T>(stepName: string, requestUrl: string, options: Record<string, unknown>) => {
    try {
      return await fetchJson<T>(requestUrl, options);
    } catch (error) {
      throw new Error(`Authentication failed at step ${stepName}`, { cause: error });
    }
  };

  const msTokens = await localFetchJson<MicrosoftTokenResponse>(
    "microsoft",
    "https://login.live.com/oauth20_token.srf",
    {
      method: "POST",
      headers: { "Content-Type": "application/x-www-form-urlencoded" },
      body: querystring.stringify({
        client_id: NMCL_MICROSOFT_ENTRA_APP_ID,
        ...msCredentials,
        redirect_uri: redirectUrl,
      }),
    },
  );

  const xboxLiveData = await localFetchJson<XboxLiveResponse>(
    "xbox_live",
    "https://user.auth.xboxlive.com/user/authenticate",
    {
      method: "POST",
      headers: { "Content-Type": "application/json", Accept: "application/json" },
      body: JSON.stringify({
        Properties: {
          AuthMethod: "RPS",
          SiteName: "user.auth.xboxlive.com",
          RpsTicket: `d=${msTokens.access_token}`,
        },
        RelyingParty: "http://auth.xboxlive.com",
        TokenType: "JWT",
      }),
    },
  );

  const xstsData = await localFetchJson<XstsResponse>(
    "xsts",
    "https://xsts.auth.xboxlive.com/xsts/authorize",
    {
      method: "POST",
      headers: { "Content-Type": "application/json", Accept: "application/json" },
      body: JSON.stringify({
        Properties: {
          SandboxId: "RETAIL",
          UserTokens: [xboxLiveData.Token],
        },
        RelyingParty: "rp://api.minecraftservices.com/",
        TokenType: "JWT",
      }),
    },
  );

  const mcData = await localFetchJson<MinecraftAuthResponse>(
    "minecraft",
    "https://api.minecraftservices.com/authentication/login_with_xbox",
    {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        identityToken: `XBL3.0 x=${xstsData.DisplayClaims.xui[0]?.uhs};${xstsData.Token}`,
      }),
    },
  );

  const mcProfile = await localFetchJson<MinecraftProfileResponse>(
    "minecraft_profile",
    "https://api.minecraftservices.com/minecraft/profile",
    {
      headers: { Authorization: `Bearer ${mcData.access_token}` },
    },
  );

  return {
    microsoft: {
      refresh_token: msTokens.refresh_token,
      expires_on: Math.floor(Date.now() / 1000) + 90 * 86400,
    },
    minecraft: {
      access_token: mcData.access_token,
      expires_on: Math.floor(Date.now() / 1000) + mcData.expires_in,
      username: mcProfile.name,
      uuid: mcProfile.id,
    },
  };
}

function waitForAbort(abortSignal: AbortSignal): Promise<void> {
  if (abortSignal.aborted) {
    return Promise.resolve();
  }

  return new Promise((resolve) => {
    abortSignal.addEventListener("abort", () => resolve(), { once: true });
  });
}

function isNodeError(error: unknown): error is NodeJS.ErrnoException {
  return error instanceof Error && "code" in error;
}
