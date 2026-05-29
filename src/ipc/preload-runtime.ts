import { contextBridge, ipcRenderer } from "electron";

import { IPC_ABORT_CHANNEL, IPC_API_CHANNEL, IPC_PROGRESS_CHANNEL } from "./channels.js";
import type { AbortableIpcCall, IpcInvokeEnvelope } from "./types.js";

export type PreloadApiDescriptor = {
  readonly name: string;
  readonly hasArg: boolean;
  readonly hasProgress: boolean;
  readonly abortable: boolean;
};

type ProgressCallback = (message: unknown) => void;

const progressCallbacks = new Map<number, ProgressCallback>();
let nextCallId = 1;
let progressListenerInstalled = false;

export function exposeIpcApi(descriptors: readonly PreloadApiDescriptor[]): void {
  installProgressListener();

  const api = {};
  const apiAbortable = {};

  for (const descriptor of descriptors) {
    assignNested(api, descriptor.name, (...args: unknown[]) => {
      const parsed = parseRendererArgs(descriptor, args);
      return invokeApi(descriptor, parsed.arg, parsed.onProgress).promise;
    });

    if (descriptor.abortable) {
      assignNested(apiAbortable, descriptor.name, (...args: unknown[]) => {
        const parsed = parseRendererArgs(descriptor, args);
        return invokeApi(descriptor, parsed.arg, parsed.onProgress);
      });
    }
  }

  contextBridge.exposeInMainWorld("api", api);
  contextBridge.exposeInMainWorld("apiAbortable", apiAbortable);
}

function installProgressListener(): void {
  if (progressListenerInstalled) {
    return;
  }

  ipcRenderer.on(IPC_PROGRESS_CHANNEL, (_event, callId: unknown, message: unknown) => {
    if (typeof callId !== "number" || !Number.isSafeInteger(callId)) {
      return;
    }
    progressCallbacks.get(callId)?.(message);
  });

  progressListenerInstalled = true;
}

function invokeApi(
  descriptor: PreloadApiDescriptor,
  arg: unknown,
  onProgress: ProgressCallback | undefined,
): AbortableIpcCall<unknown> {
  const callId = allocateCallId();
  if (descriptor.hasProgress && onProgress) {
    progressCallbacks.set(callId, onProgress);
  }

  const envelope: IpcInvokeEnvelope = {
    name: descriptor.name,
    callId,
    arg,
  };

  const promise = ipcRenderer
    .invoke(IPC_API_CHANNEL, envelope)
    .finally(() => {
      progressCallbacks.delete(callId);
    });

  let abortSent = false;
  return {
    promise,
    callId,
    abort: () => {
      if (abortSent) {
        return;
      }
      abortSent = true;
      ipcRenderer.send(IPC_ABORT_CHANNEL, callId);
    },
  };
}

function parseRendererArgs(
  descriptor: PreloadApiDescriptor,
  args: readonly unknown[],
): { arg: unknown; onProgress: ProgressCallback | undefined } {
  if (descriptor.hasArg && descriptor.hasProgress) {
    return {
      arg: args[0],
      onProgress: normalizeProgressCallback(args[1]),
    };
  }

  if (descriptor.hasArg) {
    return {
      arg: args[0],
      onProgress: undefined,
    };
  }

  if (descriptor.hasProgress) {
    return {
      arg: undefined,
      onProgress: normalizeProgressCallback(args[0]),
    };
  }

  return {
    arg: undefined,
    onProgress: undefined,
  };
}

function normalizeProgressCallback(value: unknown): ProgressCallback | undefined {
  return typeof value === "function" ? (value as ProgressCallback) : undefined;
}

function allocateCallId(): number {
  const callId = nextCallId;
  nextCallId += 1;
  if (!Number.isSafeInteger(nextCallId)) {
    nextCallId = 1;
  }
  return callId;
}

function assignNested(root: Record<string, unknown>, dottedName: string, value: unknown): void {
  const parts = dottedName.split(".");
  let current = root;

  for (let index = 0; index < parts.length; index += 1) {
    const part = parts[index];
    if (index === parts.length - 1) {
      current[part] = value;
      return;
    }

    const next = current[part];
    if (next && typeof next === "object") {
      current = next as Record<string, unknown>;
      continue;
    }

    const created: Record<string, unknown> = {};
    current[part] = created;
    current = created;
  }
}
