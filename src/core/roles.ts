/**
 * Which fact files feed which target role (see docs/ARCHITECTURE.md, "Roles").
 * Profile files: facts/profile.md, facts/preferences.md, and facts/from-<agent>-profile.md (entries harvested
 * from an agent's profile file, such as Hermes USER.md). Everything else is "memory".
 */
export function isProfileFile(file: string): boolean {
  const base = file.split("/").pop() ?? file;
  return base === "profile.md" || base === "preferences.md" || /^from-[\w.-]+-profile\.md$/.test(base);
}

/** The fact file a fact proposed by `by` lands in. `role` is the role of the agent file it came from. */
export function harvestFile(by: string, role?: "profile" | "memory" | "all"): string {
  if (!by.startsWith("agent:")) return "general.md";
  const agent = by.slice(6).replace(/[^\w.-]/g, "_");
  return role === "profile" ? `from-${agent}-profile.md` : `from-${agent}.md`;
}
