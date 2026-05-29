export type IpcParameterKind = "arg" | "progress" | "abortSignal";

export type IpcInvokeEnvelope = {
  readonly name: string;
  readonly callId: number;
  readonly arg?: unknown;
};

export type AbortableIpcCall<TResult> = {
  readonly promise: Promise<TResult>;
  readonly abort: () => void;
  readonly callId: number;
};
