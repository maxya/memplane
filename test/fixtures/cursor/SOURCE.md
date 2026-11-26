# Cursor fixtures: SYNTHETIC

`memplane.mdc` is the file memplane itself writes into `<project>/.cursor/rules/`; it is not copied from Cursor.

- Docs: https://cursor.com/docs/context/rules (project rules are `.mdc` files in `.cursor/rules` with
  `description`, `globs` and `alwaysApply` frontmatter; `alwaysApply: true` = "Apply to every chat session";
  User Rules are "global to your Cursor environment" and live in Cursor's settings, not in a file).
- Built: 2026-11-26. TODO(verify): that Cursor loads this file as an always-applied rule (BLOCKED.md).
