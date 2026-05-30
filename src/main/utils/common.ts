import crypto from "node:crypto";
import fs from "node:fs";
import { createRequire } from "node:module";
import path from "node:path";
import { pipeline } from "node:stream/promises";

const require = createRequire(import.meta.url);
const makeFetchHappen = require("make-fetch-happen") as {
  defaults(options: Record<string, unknown>): (url: string, options?: Record<string, unknown>) => Promise<ResponseLike>;
};

type ResponseLike = {
  readonly ok: boolean;
  readonly status: number;
  readonly body: NodeJS.ReadableStream;
  json(): Promise<unknown>;
  text(): Promise<string>;
};

type FetchOptions = Record<string, unknown> & {
  readonly headers?: Record<string, string>;
  readonly signal?: AbortSignal;
};

type DownloadExpected = {
  readonly size?: number;
  readonly md5?: string;
  readonly sha1?: string;
  readonly sha256?: string;
  readonly sha512?: string;
};

type HashAlgorithm = "md5" | "sha1" | "sha256" | "sha512";

export class AsyncQueue {
  readonly limit: number;
  private active = 0;
  private readonly queue: Array<() => void> = [];

  constructor(limit = 10) {
    this.limit = limit;
  }

  enqueue<T>(workload: () => Promise<T>): Promise<T> {
    return new Promise((resolve, reject) => {
      const task = () => {
        this.active += 1;
        workload()
          .then(resolve)
          .catch(reject)
          .finally(() => {
            this.active -= 1;
            if (this.queue.length > 0 && this.active < this.limit) {
              this.queue.shift()?.();
            }
          });
      };

      if (this.active < this.limit) {
        task();
      } else {
        this.queue.push(task);
      }
    });
  }
}

const fetchQueue = new AsyncQueue();
const cachedFetch = makeFetchHappen.defaults({
  retry: 2,
  cachePath: "./.temp/fetch-cache",
});

export async function fetchWithCache(url: string, options: FetchOptions = {}): Promise<ResponseLike> {
  const requestOptions = {
    ...options,
    headers: {
      "User-Agent": "sdauwidhwa/NMCL(nodejs.minecraft.launcher@gmail.com)",
      ...(options.headers ?? {}),
    },
  };

  return fetchQueue.enqueue(async () => {
    const response = await cachedFetch(url, requestOptions);
    if (!response.ok) {
      throw new Error(`HTTP error ${response.status}`);
    }
    return response;
  });
}

export async function fetchJson<T>(url: string, options: FetchOptions = {}): Promise<T> {
  return (await fetchWithCache(url, options)).json() as Promise<T>;
}

export async function fetchText(url: string, options: FetchOptions = {}): Promise<string> {
  return (await fetchWithCache(url, options)).text();
}

const downloadTemp = {
  serial: 0,
  prefix: new Date().toISOString().replace(/[:.]/g, "-"),
};

export async function downloadFile(
  url: string,
  filePath: string | null = null,
  expected: DownloadExpected = {},
  signal?: AbortSignal,
): Promise<string> {
  signal?.throwIfAborted();

  const resolvedFilePath =
    filePath ?? path.resolve(`./.temp/download/${downloadTemp.prefix}-${downloadTemp.serial++}${path.extname(new URL(url).pathname)}`);

  const checkResult = await checkFile(resolvedFilePath, expected);
  if (checkResult === true) {
    return resolvedFilePath;
  }

  await fs.promises.mkdir(path.dirname(resolvedFilePath), { recursive: true });

  const response = await fetchWithCache(url, { signal });
  await pipeline(response.body, fs.createWriteStream(resolvedFilePath));

  if ((await checkFile(resolvedFilePath, expected)) === false) {
    throw new Error(`Downloaded file failed verification. ${resolvedFilePath}`);
  }

  return resolvedFilePath;
}

async function checkFile(filePath: string, expected: DownloadExpected): Promise<boolean | null> {
  try {
    const stats = await fs.promises.stat(filePath);
    if (!stats.isFile()) {
      return false;
    }

    if (expected.size !== undefined && stats.size !== expected.size) {
      return false;
    }
  } catch (error) {
    if (isNodeError(error) && error.code === "ENOENT") {
      return false;
    }
    throw error;
  }

  const algorithms = Object.keys(expected).filter(isHashAlgorithm);
  const result = await getFileHash(filePath, algorithms);
  if (algorithms.some((algorithm) => result[algorithm] !== expected[algorithm])) {
    return false;
  }

  if (algorithms.length === 0 && expected.size === undefined) {
    return null;
  }
  return true;
}

export function getFileHash(
  input: string | NodeJS.ReadableStream,
  algorithms: readonly HashAlgorithm[] = ["sha256"],
): Promise<Partial<Record<HashAlgorithm, string>>> {
  return new Promise((resolve, reject) => {
    const selected = algorithms.filter(isHashAlgorithm);
    if (selected.length === 0) {
      resolve({});
      return;
    }

    const stream: NodeJS.ReadableStream = typeof input === "string" ? fs.createReadStream(input) : input;
    stream.on("error", reject);

    const hashes = selected.map((algorithm) => ({
      algorithm,
      hash: crypto.createHash(algorithm),
    }));

    stream.on("data", (chunk: Buffer) => {
      hashes.forEach(({ hash }) => hash.update(chunk));
    });

    stream.on("end", () => {
      const results: Partial<Record<HashAlgorithm, string>> = {};
      hashes.forEach(({ algorithm, hash }) => {
        results[algorithm] = hash.digest("hex");
      });
      resolve(results);
    });
  });
}

export class ObjectFileMapper<TData extends object> {
  readonly filePath: string;
  readonly defaultGenerator: () => TData;
  readonly timeoutMs: number;

  private data: TData | null = null;
  private timer: ReturnType<typeof setTimeout> | null = null;

  constructor(filePath: string, defaultGenerator: () => TData, timeoutMs = 100) {
    this.filePath = path.resolve(filePath);
    this.defaultGenerator = defaultGenerator;
    this.timeoutMs = timeoutMs;
  }

  async get(): Promise<TData> {
    if (this.data) {
      return this.data;
    }

    try {
      const content = await fs.promises.readFile(this.filePath, "utf8");
      this.data = JSON.parse(content) as TData;
      this.scheduleExpire();
      return this.data;
    } catch (error) {
      if (isNodeError(error) && error.code === "ENOENT") {
        const data = this.defaultGenerator();
        this.set(data);
        return data;
      }
      throw error;
    }
  }

  set(data: TData): void {
    this.data = data;
    this.scheduleWrite();
  }

  async setAndFlush(data: TData): Promise<void> {
    if (this.timer) {
      clearTimeout(this.timer);
      this.timer = null;
    }
    this.data = data;
    await this.writeAndExpire();
  }

  private scheduleWrite(): void {
    if (this.timer) {
      clearTimeout(this.timer);
    }

    this.timer = setTimeout(() => {
      void this.writeAndExpire();
    }, this.timeoutMs);
  }

  private scheduleExpire(): void {
    if (this.timer) {
      clearTimeout(this.timer);
    }

    this.timer = setTimeout(() => {
      this.data = null;
      this.timer = null;
    }, this.timeoutMs);
  }

  private async writeAndExpire(): Promise<void> {
    try {
      const json = JSON.stringify(this.data, null, 2);
      await fs.promises.mkdir(path.dirname(this.filePath), { recursive: true });
      await fs.promises.writeFile(this.filePath, json, "utf8");
      this.data = null;
      this.timer = null;
    } catch (error) {
      throw new Error(`Failed saving file: ${this.filePath}`, { cause: error });
    }
  }
}

function isHashAlgorithm(value: string): value is HashAlgorithm {
  return value === "md5" || value === "sha1" || value === "sha256" || value === "sha512";
}

function isNodeError(error: unknown): error is NodeJS.ErrnoException {
  return error instanceof Error && "code" in error;
}
