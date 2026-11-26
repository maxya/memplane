import { readdirSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { describe, expect, it } from "vitest";
import { splitFrontmatter } from "../src/adapters/sources.js";

const ROOT = join(import.meta.dirname, "..");
const PLUGIN = join(ROOT, "plugin");
const json = (p: string) => JSON.parse(readFileSync(p, "utf8")) as Record<string, unknown>;
const schema = (name: string) =>
  json(join(ROOT, "test", "fixtures", "agent-plugins", name)) as {
    $id: string;
    properties: Record<string, { pattern?: string; const?: string }>;
    required: string[];
    $defs?: Record<string, { properties: Record<string, unknown>; required: string[] }>;
  };
const version = (json(join(ROOT, "package.json")) as { version: string }).version;

describe("Agent Plugins 1.0.0 package (plugin/)", () => {
  it("plugin.json follows the official manifest schema", () => {
    const s = schema("plugin.schema.json");
    const m = json(join(PLUGIN, "plugin.json"));
    expect(m.$schema).toBe(s.$id);
    for (const k of s.required) expect(m).toHaveProperty(k);
    for (const k of Object.keys(m)) expect(Object.keys(s.properties)).toContain(k); // closed schema
    expect(m.name).toMatch(new RegExp(s.properties.name.pattern ?? "^$"));
    expect(m.version).toBe(version);
  });

  it("mcp.json follows the official MCP configuration schema", () => {
    const s = schema("mcp.schema.json");
    const m = json(join(PLUGIN, "mcp.json")) as {
      $schema: string;
      mcpServers: Record<string, Record<string, unknown>>;
    };
    expect(m.$schema).toBe(s.$id);
    expect(Object.keys(m).sort()).toEqual(["$schema", "mcpServers"]);
    const stdio = s.$defs?.stdioServer;
    for (const server of Object.values(m.mcpServers)) {
      expect(server.type).toBe("stdio");
      for (const k of stdio?.required ?? []) expect(server).toHaveProperty(k);
      for (const k of Object.keys(server)) expect(Object.keys(stdio?.properties ?? {})).toContain(k);
    }
    expect(m.mcpServers.memplane.args).toContain("mcp");
  });

  it("every skill under skills/ is a valid Agent Skill whose name matches its folder", () => {
    for (const dir of readdirSync(join(PLUGIN, "skills"))) {
      const [fm] = splitFrontmatter(readFileSync(join(PLUGIN, "skills", dir, "SKILL.md"), "utf8"));
      const name = /^name:\s*(.+)$/m.exec(fm)?.[1].trim();
      const description = /^description:\s*(.+)$/m.exec(fm)?.[1].trim() ?? "";
      expect(name).toBe(dir);
      expect(name).toMatch(/^(?!-)(?!.*--)[a-z0-9-]{1,64}(?<!-)$/);
      expect(description.length).toBeGreaterThan(0);
      expect(description.length).toBeLessThanOrEqual(1024);
    }
  });

  it("ships the same skill as skills/memplane at the repo root", () => {
    expect(readFileSync(join(PLUGIN, "skills", "memplane", "SKILL.md"), "utf8")).toBe(
      readFileSync(join(ROOT, "skills", "memplane", "SKILL.md"), "utf8"),
    );
  });
});

describe("Claude Code plugin manifest (plugin/.claude-plugin)", () => {
  it("has a name, the package version, and the same MCP server", () => {
    const m = json(join(PLUGIN, ".claude-plugin", "plugin.json"));
    expect(m.name).toBe("memplane");
    expect(m.version).toBe(version);
    const mcp = json(join(PLUGIN, ".mcp.json")) as { mcpServers: Record<string, { command: string; args: string[] }> };
    expect(mcp.mcpServers.memplane.command).toBe("npx");
    expect(mcp.mcpServers.memplane.args.slice(0, 3)).toEqual(["-y", "memplane", "mcp"]);
  });
});
