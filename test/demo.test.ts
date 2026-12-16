import { execFileSync } from "node:child_process";
import { mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { describe, expect, it } from "vitest";

const ROOT = join(import.meta.dirname, "..");

describe("README demo script", () => {
  // demo.sh is a bash script; skipped where bash is not the usual shell (Windows runners).
  it.skipIf(process.platform === "win32")(
    "runs end to end in a throwaway HOME: harvest from Claude Code, Hermes knows it, forget removes it everywhere",
    () => {
      const config = join(tmpdir(), "xdg");
      mkdirSync(join(config, "opencode"), { recursive: true });
      const outside = join(config, "opencode", "AGENTS.md");
      writeFileSync(outside, "Leave this alone");
      const out = execFileSync("bash", [join(ROOT, "demo", "demo.sh")], {
        cwd: ROOT,
        encoding: "utf8",
        env: {
          ...process.env,
          XDG_CONFIG_HOME: config,
          MEMPLANE: "node --import tsx src/cli.ts",
        },
      });
      expect(readFileSync(outside, "utf8")).toBe("Leave this alone");
      expect(out).toContain("Uses pnpm, never npm"); // Hermes USER.md
      expect(out).toContain('"by": "agent:claude-code"');
      expect(out).toContain("pnpm: not found in Hermes, Codex or OpenClaw");
    },
    60_000,
  );
});
