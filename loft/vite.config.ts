import { cpSync, mkdirSync } from "node:fs";
import { defineConfig } from "vite";

// Serve MediaPipe's wasm from our own origin so the game runs with no internet.
const from = "node_modules/@mediapipe/tasks-vision/wasm/";
mkdirSync("public/wasm", { recursive: true });
for (const f of ["vision_wasm_module_internal.js", "vision_wasm_module_internal.wasm"]) {
  cpSync(from + f, "public/wasm/" + f);
}

export default defineConfig({
  base: "./", // works from any folder of any site, e.g. name.github.io/loft/
  worker: { format: "es" },
  build: { target: "es2022", chunkSizeWarningLimit: 1200 },
});
