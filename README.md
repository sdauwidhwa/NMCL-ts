# NMCL TypeScript IPC Generator

This repo contains the first TS-port step for NMCL: a small framework that turns annotated main-process functions into Electron IPC wiring and renderer TypeScript globals.

## Workflow

Annotate exported main-process functions with `@ipcApi` in `src/main/api/**/*.ts`, then run:

```sh
npm run generate:ipc
```

`npm run build` and `npm run typecheck` run the generator first.

The generator writes:

- `src/generated/main-ipc.ts` - registers handlers in the main process.
- `src/generated/preload-api.ts` - exposes `globalThis.api` and `globalThis.apiAbortable`.
- `src/generated/global.d.ts` - renderer-facing TypeScript definitions.
- `src/generated/ipc-manifest.json` - readable generator metadata.

## TypeScript Projects

The root `tsconfig.json` is a solution file. The actual projects are parallel:

- `src/main/tsconfig.json` - Electron main/preload/generated IPC runtime.
- `src/renderer/tsconfig.json` - Vite React renderer.

Both extend `tsconfig.base.json`.

## Renderer

The renderer is a Vite React app rooted at `src/renderer`.

```sh
npm run dev
```

starts Vite and Electron together. Use this when testing preload-backed calls.

```sh
npm run dev:renderer
```

starts only the Vite renderer server at `http://127.0.0.1:5173`.

Production builds compile Electron main/preload code with `tsc` and bundle the renderer with Vite:

```sh
npm run build
```

## Main Declaration Shape

The generator infers the renderer API from parameter names:

- `onProgress` is mapped to the renderer progress callback.
- `abortSignal` is mapped to an abortable renderer call.
- Any one remaining parameter is the single IPC argument.

```ts
/**
 * @ipcApi
 * @parallel true
 */
export async function apicall1(
  theOnlyArg: DemoTimerArg,
  onProgress: (message: DemoTimerProgress) => void,
  abortSignal: AbortSignal,
): Promise<DemoTimerResult> {
  // main process work
}
```

Renderer usage:

```ts
const { promise, abort } = globalThis.apiAbortable.apicall1(
  { label: "download", steps: 10 },
  console.log,
);

abort();
await promise;
```

Progress-only and plain calls use `globalThis.api`:

```ts
await globalThis.api.apicall2({ label: "progress-only" }, console.log);
const result = await globalThis.api.apicall4();
```

Event watching uses the same mechanics. `watchClock` is just an abortable call that keeps reporting progress until aborted:

```ts
const clock = globalThis.apiAbortable.watchClock(console.log);
setTimeout(clock.abort, 5000);
await clock.promise;
```

`@parallel false` can be used for methods that must not run concurrently because of an underlying resource consistency constraint. Methods are parallel by default.
