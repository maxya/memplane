import { describe, expect, it } from "vitest";
import { BEGIN, END, spliceBlock, splitBlock } from "../src/adapters/block.js";
import { parseConfig } from "../src/config.js";

describe("managed block", () => {
  it("appends a block once and preserves everything outside it", () => {
    const user = "# Rules\n\n- Run tests first\n";
    const once = spliceBlock(user, ["Uses pnpm"]);
    expect(once.startsWith(user.trimEnd())).toBe(true);
    expect(once).toContain(`${BEGIN}\n## Memory (from memplane)\n- Uses pnpm\n${END}`);
    const twice = spliceBlock(`${once}\nTrailing user note\n`, ["Uses pnpm", "Dark mode"]);
    expect(twice).toContain("- Run tests first");
    expect(twice).toContain("Trailing user note");
    expect(twice.match(new RegExp(BEGIN.replace(/[()]/g, "\\$&"), "g"))).toHaveLength(1);
    expect(splitBlock(twice).inside).toEqual(["Uses pnpm", "Dark mode"]);
  });

  it("leaves a file without a block untouched when there is nothing to write", () => {
    expect(spliceBlock("hello\n", [])).toBe("hello\n");
  });
});

describe("config", () => {
  it("never lets external trust be auto-accepted", () => {
    const c = parseConfig('[policy]\nauto_accept = ["external", "user-stated"]\nquarantine = []\n', "/home/x");
    expect(c.policy.autoAccept).toEqual(["user-stated"]);
    expect(c.policy.quarantine).toContain("external");
  });
  it("expands ~ in target paths", () => {
    const c = parseConfig('[targets.hermes]\npath = "~/agents/hermes"\nshare_of_budget = 0.3\n', "/home/x");
    expect(c.targets.hermes).toMatchObject({ enabled: true, path: "/home/x/agents/hermes", share_of_budget: 0.3 });
  });
});
