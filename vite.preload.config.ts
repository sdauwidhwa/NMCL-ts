import path from "node:path";
import { fileURLToPath } from "node:url";

import { defineConfig } from "vite";

const dirname = path.dirname(fileURLToPath(import.meta.url));

export default defineConfig({
  build: {
    emptyOutDir: false,
    lib: {
      entry: path.join(dirname, "src", "preload.ts"),
      formats: ["cjs"],
      fileName: () => "preload.cjs",
    },
    outDir: path.join(dirname, "dist"),
    rollupOptions: {
      external: ["electron"],
    },
  },
});
