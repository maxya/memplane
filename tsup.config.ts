import { defineConfig } from "tsup";

export default defineConfig({
  entry: ["src/cli.ts"],
  format: ["esm"],
  target: "node22",
  platform: "node",
  banner: { js: "#!/usr/bin/env node" },
  clean: true,
  // node:sqlite only exists with the prefix; never strip "node:" from imports.
  removeNodeProtocol: false,
  external: ["node:sqlite"],
  sourcemap: true,
});
