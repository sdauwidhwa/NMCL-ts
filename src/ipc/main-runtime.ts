import { ipcMain, type IpcMainEvent, type IpcMainInvokeEvent, type WebContents } from "electron";

import { IPC_ABORT_CHANNEL, IPC_API_CHANNEL, IPC_PROGRESS_CHANNEL } from "./channels.js";
import type { IpcInvokeEnvelope, IpcParameterKind } from "./types.js";

type IpcApiHandler = (...args: any[]) => unknown;

export type IpcApiDescriptor = {
  readonly name: string;
  readonly handler: IpcApiHandler;
  readonly paramKinds: readonly IpcParameterKind[];
  readonly allowParallel: boolean;
};

type ActiveCall = {
  readonly apiName: string;
  readonly senderId: number;
  readonly controller: AbortController;
};

const descriptorsByName = new Map<string, IpcApiDescriptor>();
const activeCalls = new Map<number, ActiveCall>();
const activeCountByApiName = new Map<string, number>();

let handlerInstalled = false;

export function registerIpcApiDescriptors(descriptors: readonly IpcApiDescriptor[]): void {
  for (const descriptor of descriptors) {
    descriptorsByName.set(descriptor.name, descriptor);
  }

  if (handlerInstalled) {
    return;
  }

  ipcMain.handle(IPC_API_CHANNEL, invokeApi);
  ipcMain.on(IPC_ABORT_CHANNEL, abortApiCall);
  handlerInstalled = true;
}

async function invokeApi(event: IpcMainInvokeEvent, envelope: IpcInvokeEnvelope): Promise<unknown> {
  assertEnvelope(envelope);

  const descriptor = descriptorsByName.get(envelope.name);
  if (!descriptor) {
    throw new Error(`Unknown IPC API "${envelope.name}".`);
  }

  if (!descriptor.allowParallel && (activeCountByApiName.get(descriptor.name) ?? 0) > 0) {
    throw new Error(`IPC API "${descriptor.name}" does not allow parallel invocations.`);
  }

  const controller = new AbortController();
  const activeCall: ActiveCall = {
    apiName: descriptor.name,
    senderId: event.sender.id,
    controller,
  };

  activeCalls.set(envelope.callId, activeCall);
  incrementActiveCount(descriptor.name);

  try {
    const args = descriptor.paramKinds.map((kind) =>
      materializeHandlerArgument(kind, envelope, event.sender, controller),
    );
    return await descriptor.handler(...args);
  } finally {
    activeCalls.delete(envelope.callId);
    decrementActiveCount(descriptor.name);
  }
}

function abortApiCall(event: IpcMainEvent, callId: unknown): void {
  if (typeof callId !== "number" || !Number.isSafeInteger(callId)) {
    return;
  }

  const activeCall = activeCalls.get(callId);
  if (!activeCall || activeCall.senderId !== event.sender.id) {
    return;
  }

  activeCall.controller.abort();
}

function materializeHandlerArgument(
  kind: IpcParameterKind,
  envelope: IpcInvokeEnvelope,
  sender: WebContents,
  controller: AbortController,
): unknown {
  if (kind === "arg") {
    return envelope.arg;
  }

  if (kind === "progress") {
    return (message: unknown) => {
      if (!sender.isDestroyed()) {
        sender.send(IPC_PROGRESS_CHANNEL, envelope.callId, message);
      }
    };
  }

  return controller.signal;
}

function assertEnvelope(envelope: IpcInvokeEnvelope): void {
  if (!envelope || typeof envelope !== "object") {
    throw new Error("Invalid IPC API envelope.");
  }
  if (typeof envelope.name !== "string" || envelope.name.length === 0) {
    throw new Error("Invalid IPC API name.");
  }
  if (!Number.isSafeInteger(envelope.callId)) {
    throw new Error("Invalid IPC API call id.");
  }
}

function incrementActiveCount(apiName: string): void {
  activeCountByApiName.set(apiName, (activeCountByApiName.get(apiName) ?? 0) + 1);
}

function decrementActiveCount(apiName: string): void {
  const nextCount = (activeCountByApiName.get(apiName) ?? 1) - 1;
  if (nextCount <= 0) {
    activeCountByApiName.delete(apiName);
    return;
  }
  activeCountByApiName.set(apiName, nextCount);
}
