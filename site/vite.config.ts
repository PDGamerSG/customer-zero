import { fileURLToPath } from "node:url";
import react from "@vitejs/plugin-react";
import { defineConfig } from "vite";

const at = (path: string): string => fileURLToPath(new URL(path, import.meta.url));

export default defineConfig({
  base: "./",
  plugins: [react()],
  build: {
    rolldownOptions: {
      input: { home: at("./index.html"), night: at("./night.html") },
    },
  },
  // The viewer reuses the report's counting rules from the repository's src/.
  server: { fs: { allow: [at("."), at("../src")] } },
});
