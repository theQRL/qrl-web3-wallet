import react from "@vitejs/plugin-react-swc";
import path from "node:path";
import nodePolyfills from "rollup-plugin-node-polyfills";
import { build, defineConfig, type Plugin } from "vite";
import pkg from "./package.json" with { type: "json" };
import manifest from "./src/manifest.json" with { type: "json" };

const shared = {
  define: { global: "globalThis" },
  resolve: {
    alias: {
      "@": path.resolve(import.meta.dirname, "src"),
      events: path.resolve(
        import.meta.dirname,
        "node_modules/rollup-plugin-node-polyfills/polyfills/events.js",
      ),
      buffer: "buffer",
    },
  },
};

// nodePolyfills() swaps `process` for a stand-in with an empty `env`, before
// Vite can fill in NODE_ENV. React would then choose its development build at
// run time, where StrictMode mounts every screen twice: the first unmount
// closes the approval screen's port and the request counts as rejected.
const productionMode: Plugin = {
  name: "production-mode",
  transform(code) {
    if (!code.includes("process.env.NODE_ENV")) return null;
    return {
      code: code.replaceAll("process.env.NODE_ENV", JSON.stringify("production")),
      map: null,
    };
  },
};

const scriptPath = (file: string) => file.replace(/\.ts$/, ".js");
const background = manifest.background.service_worker;

// Chrome loads content scripts as classic scripts. Bundle each independently
// so neither execution world needs imports or access to the popup's chunks.
const extension: Plugin = {
  name: "wallet-extension",
  async generateBundle() {
    for (const input of manifest.content_scripts.flatMap(({ js }) => js)) {
      const result = await build({
        ...shared,
        configFile: false,
        publicDir: false,
        build: {
          write: false,
          rolldownOptions: {
            input,
            plugins: [productionMode, nodePolyfills() as Plugin],
            output: { format: "iife", codeSplitting: false },
          },
        },
      });
      if (
        Array.isArray(result) ||
        !("output" in result) ||
        result.output.length !== 1
      ) {
        throw new Error(`Expected a standalone bundle for ${input}`);
      }
      const [chunk] = result.output;
      for (const id of chunk.moduleIds) {
        if (path.isAbsolute(id)) this.addWatchFile(id);
      }
      this.emitFile({
        type: "asset",
        fileName: scriptPath(input),
        source: chunk.code,
      });
    }

    this.emitFile({
      type: "asset",
      fileName: "manifest.json",
      source: JSON.stringify({
        ...manifest,
        version: pkg.version,
        action: {
          ...manifest.action,
          default_popup: manifest.action.default_popup + "?actionPopup=1",
        },
        background: {
          ...manifest.background,
          service_worker: scriptPath(background),
        },
        content_scripts: manifest.content_scripts.map((entry) => ({
          ...entry,
          js: entry.js.map(scriptPath),
        })),
      }),
    });
  },
};

export default defineConfig({
  ...shared,
  plugins: [react(), extension],
  build: {
    outDir: "Extension",
    emptyOutDir: true,
    rolldownOptions: {
      input: { popup: "index.html", serviceWorker: background },
      plugins: [productionMode, nodePolyfills() as Plugin],
      // The MV3 background worker is an ES module, so import.meta.url is valid.
      output: {
        entryFileNames: ({ name }) =>
          name === "serviceWorker"
            ? scriptPath(background)
            : "assets/[name]-[hash].js",
      },
    },
  },
});
