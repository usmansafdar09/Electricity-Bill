import { defineConfig } from "vite";
import { resolve } from "node:path";

// Relative base so the built app works from any folder or static host.
// Two pages: the calculator and the "How it works" page.
export default defineConfig({
  base: "./",
  build: {
    rollupOptions: {
      input: { main: resolve(__dirname, "index.html"), architecture: resolve(__dirname, "architecture.html") },
    },
  },
});
