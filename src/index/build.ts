import { type Ctx, paths } from "../paths.js";
import { loadCandidates, looksSecret, secretAllowList } from "../store.js";
import { FactIndex } from "./fts.js";

/** Open the index and refresh it from the store. Cheap at personal scale (thousands of facts). */
export function openIndex(ctx: Ctx, path = paths(ctx).index): FactIndex {
  const allow = secretAllowList(ctx);
  const rows = loadCandidates(ctx)
    .candidates.filter((c) => !c.state.forgotten && c.state.trust !== "external" && !looksSecret(ctx, c.text, allow))
    .map((c) => ({ id: c.id, text: c.text, tags: c.tags ?? [], scope: c.state.scope }));
  const idx = new FactIndex(path);
  try {
    idx.rebuild(rows);
    return idx;
  } catch (e) {
    idx.close();
    throw e;
  }
}
