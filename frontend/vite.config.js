import { fileURLToPath } from "node:url";
import { readFileSync } from "node:fs";
import { defineConfig } from "vite";
import react from "@vitejs/plugin-react";
import { VitePWA } from "vite-plugin-pwa";

// The shared modules under `shared/` are CommonJS so the backend can
// `require()` them, but Vite only executes ESM source files (and its CommonJS
// interop only covers `node_modules`). This plugin wraps them in ESM shims for
// dev and build, so the React app consumes the very same definitions.
const sharedPermissionsPath = fileURLToPath(
  new URL("../shared/permissions.js", import.meta.url),
);
const sharedLimitsPath = fileURLToPath(
  new URL("../shared/limits.js", import.meta.url),
);

function sharedModulesPlugin() {
  return {
    name: "shared-cjs-esm",
    enforce: "pre",
    transform(code, id) {
      const file = id.split("?")[0];
      if (file === sharedPermissionsPath) {
        return {
          // Prepend on the same line so original line numbers are preserved.
          // The shared module already declares its exports at top level, so we
          // only have to re-export them (keep in sync with shared/permissions.js).
          code:
            `const module = { exports: {} }; ${code}\n` +
            "export { can, canOwn, canModerateCommentOnOwnPost, needsTwoFactor, ROLE_RANK };\n" +
            "export default module.exports;\n",
          map: null,
        };
      }
      if (file === sharedLimitsPath) {
        return {
          code:
            `const module = { exports: {} }; ${code}\n` +
            "export const LIMITS = module.exports.LIMITS;\n" +
            "export default module.exports;\n",
          map: null,
        };
      }
      return null;
    },
  };
}

export default defineConfig({
  plugins: [
    react(),
    sharedModulesPlugin(),
    VitePWA({
      // `injectManifest` lets us keep custom push/message handlers while
      // Workbox injects the hashed app-shell precache manifest at build time.
      strategies: "injectManifest",
      srcDir: "src",
      filename: "sw.js",
      // Registration is done explicitly in `main.jsx` via workbox-window.
      injectRegister: false,
      // `public/manifest.json` remains the single source of truth; do not let
      // the plugin generate or inject a second manifest.
      manifest: false,
      injectManifest: {
        globPatterns: ["**/*.{js,css,html,png,svg,ico,json,woff,woff2}"],
        // Never precache the SW itself, and skip deploy-only metadata files.
        globIgnores: ["**/sw.js", "**/robots.txt", "**/sitemap.xml"],
        // The emoji picker/PDF chunks are large; keep the limit generous but
        // bounded so a single huge asset cannot silently break install.
        maximumFileSizeToCacheInBytes: 5 * 1024 * 1024,
      },
      devOptions: {
        // Dev uses Vite's live module graph; a SW cache would serve stale code.
        enabled: false,
      },
    }),
  ],
  define: {
    global: "globalThis",
    __APP_VERSION__: JSON.stringify(
      JSON.parse(readFileSync(new URL("./package.json", import.meta.url), "utf8")).version,
    ),
  },
  server: {
    port: 5173,
    open: true,
    fs: {
      // The shared RBAC module lives outside the Vite root: allow the app
      // root (default) plus the `shared/` folder that holds it.
      allow: [".", "../shared"],
    },
  },
  build: {
    target: "es2020",
    sourcemap: false,
    rollupOptions: {
      output: {
        // Vite 8 (rolldown) only accepts manualChunks as a function.
        manualChunks(id) {
          if (!id.includes("node_modules")) return undefined;
          const chunks = {
            vendor: ["/react/", "/react-dom/", "/react-router-dom/", "/react-router/", "/scheduler/"],
            socket: ["/socket.io-client/", "/engine.io-client/", "/socket.io-parser/"],
            lucide: ["/lucide-react/"],
            fa: ["/@fortawesome/"],
            pdf: ["/jspdf/"],
            emoji: ["/emoji-picker-react/"],
          };
          for (const [name, pkgs] of Object.entries(chunks)) {
            if (pkgs.some((pkg) => id.includes(`/node_modules${pkg}`))) return name;
          }
          return undefined;
        },
      },
    },
    chunkSizeWarningLimit: 500,
  },
});
