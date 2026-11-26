import { type Ctx, paths } from "../paths.js";
import { loadCandidates } from "../store.js";
import { FactIndex } from "./fts.js";

/** Open the index and refresh it from the store. Cheap at personal scale (thousands of facts). */
export function openIndex(ctx: Ctx, path = paths(ctx).index): FactIndex {
  const idx = new FactIndex(path);
  const rows = loadCandidates(ctx)
    .candidates.filter((c) => !c.state.forgotten && c.state.trust !== "external")
    .map((c) => ({ id: c.id, text: c.text, tags: c.tags ?? [], scope: c.state.scope }));
  idx.rebuild(rows);
  return idx;
}
