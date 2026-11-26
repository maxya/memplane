import { execFileSync } from "node:child_process";
import { join } from "node:path";
import { describe, expect, it } from "vitest";

const ROOT = join(import.meta.dirname, "..");

describe("README demo script", () => {
  // demo.sh is a bash script; skipped where bash is not the usual shell (Windows runners).
  it.skipIf(process.platform === "win32")(
    "runs end to end in a throwaway HOME: harvest from Claude Code, Hermes knows it, forget removes it everywhere",
    () => {
      const out = execFileSync("bash", [join(ROOT, "demo", "demo.sh")], {
        cwd: ROOT,
        encoding: "utf8",
        env: { ...process.env, MEMPLANE: `node ${join(ROOT, "node_modules", "tsx", "dist", "cli.mjs")} src/cli.ts` },
      });
      expect(out).toContain("Uses pnpm, never npm"); // Hermes USER.md
      expect(out).toContain('"by": "agent:claude-code"');
      expect(out).toContain("pnpm: not found in Hermes, Codex or OpenClaw");
    },
    60_000,
  );
});
