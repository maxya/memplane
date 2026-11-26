import { mkdtempSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";

// Tests never read the real home directory, git config included: a global `commit.gpgsign` or identity on the
// developer's machine must not change test behavior. Every test process gets an empty global git config.
const dir = mkdtempSync(join(tmpdir(), "memplane-gitcfg-"));
const cfg = join(dir, "gitconfig");
writeFileSync(cfg, "[init]\n\tdefaultBranch = main\n");
process.env.GIT_CONFIG_GLOBAL = cfg;
process.env.GIT_CONFIG_NOSYSTEM = "1";
