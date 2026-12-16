import { mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterAll } from "vitest";

// Every temp dir a test file creates (fake HOMEs, git repos, bundles, `mktemp` in demo.sh) lands under one root,
// which is deleted when the file is done. os.tmpdir() reads TMPDIR on each call, and child processes inherit it.
// Without this, each run left thousands of directories in /tmp and once exhausted the tmpfs inodes.
const root = mkdtempSync(join(tmpdir(), "memplane-test-"));
process.env.TMPDIR = root;
process.env.TMP = root;
process.env.TEMP = root;
process.env.XDG_CONFIG_HOME = join(root, "config");
afterAll(() => rmSync(root, { recursive: true, force: true }));

// Tests never read the real home directory, git config included: a global `commit.gpgsign` or identity on the
// developer's machine must not change test behavior. Every test file gets an empty global git config.
const cfg = join(root, "gitconfig");
writeFileSync(cfg, "[init]\n\tdefaultBranch = main\n");
process.env.GIT_CONFIG_GLOBAL = cfg;
process.env.GIT_CONFIG_NOSYSTEM = "1";
