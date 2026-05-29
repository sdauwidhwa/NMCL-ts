import path, { join as pjoin } from "node:path";

import { ObjectFileMapper } from "../utils/common.js";

const DIR_MC = pjoin(process.cwd(), ".minecraft");
const PATH_ACCOUNT_JSON = path.join(DIR_MC, "accounts.json");

export type MicrosoftAccountTokens = {
  readonly refresh_token: string;
  readonly expires_on: number;
};

export type MinecraftAccountTokens = {
  readonly access_token: string;
  readonly expires_on: number;
  readonly username: string;
  readonly uuid: string;
};

export type StoredAccount = {
  readonly microsoft: MicrosoftAccountTokens;
  readonly minecraft: MinecraftAccountTokens;
};

export type AccountFile = {
  next: number;
  accounts: Record<string, StoredAccount>;
};

export const mcAccountFile = new ObjectFileMapper<AccountFile>(PATH_ACCOUNT_JSON, () => ({
  next: 1,
  accounts: {},
}));
