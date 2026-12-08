import { defineConfig } from "vite";
export default defineConfig({
  root: "browser",
  base: "/APA-7-Reference-Agent/",
  build: { outDir: "../dist", emptyOutDir: true },
});
