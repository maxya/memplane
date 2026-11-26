import { readFileSync } from "node:fs";
import { join } from "node:path";
import { describe, expect, it } from "vitest";
import { VERSION } from "../src/version.js";

const ROOT = join(import.meta.dirname, "..");
const version = (...p: string[]) => (JSON.parse(readFileSync(join(ROOT, ...p), "utf8")) as { version: string }).version;

describe("one version everywhere", () => {
  it("package.json, both plugin manifests and the CLI/MCP version agree", () => {
    expect(version("package.json")).toBe(VERSION);
    expect(version("plugin", "plugin.json")).toBe(VERSION);
    expect(version("plugin", ".claude-plugin", "plugin.json")).toBe(VERSION);
  });
});
