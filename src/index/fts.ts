import { createRequire } from "node:module";
import type { DatabaseSync as DatabaseSyncType } from "node:sqlite";

// node:sqlite (with FTS5) is loaded lazily so the CLI can silence its ExperimentalWarning first
// (see src/quiet.ts). Swap for better-sqlite3 if your Node build lacks FTS5.
const loadSqlite = () => createRequire(import.meta.url)("node:sqlite") as { DatabaseSync: typeof DatabaseSyncType };

export interface IndexRow {
  id: string;
  text: string;
  tags: string[];
  scope: string;
}

/** Full-text index over facts. Derived data: always rebuildable from the store, never committed. */
export class FactIndex {
  private db: DatabaseSyncType;
  constructor(path: string) {
    const { DatabaseSync } = loadSqlite();
    this.db = new DatabaseSync(path);
    this.db.exec("CREATE VIRTUAL TABLE IF NOT EXISTS facts USING fts5(id UNINDEXED, text, tags, scope UNINDEXED)");
  }
  rebuild(rows: IndexRow[]): void {
    this.db.exec("BEGIN IMMEDIATE");
    try {
      this.db.exec("DELETE FROM facts");
      const ins = this.db.prepare("INSERT INTO facts (id, text, tags, scope) VALUES (?, ?, ?, ?)");
      for (const r of rows) ins.run(r.id, r.text, r.tags.join(" "), r.scope);
      this.db.exec("COMMIT");
    } catch (e) {
      this.db.exec("ROLLBACK");
      throw e;
    }
  }
  search(query: string, limit = 10): { id: string; text: string; scope: string }[] {
    // Quote each term so user input can't inject FTS5 syntax.
    const q = query
      .split(/\s+/)
      .filter(Boolean)
      .map((t) => `"${t.replaceAll('"', '""')}"`)
      .join(" ");
    if (!q) return [];
    return this.db
      .prepare("SELECT id, text, scope FROM facts WHERE facts MATCH ? ORDER BY rank LIMIT ?")
      .all(q, limit) as { id: string; text: string; scope: string }[];
  }
  close(): void {
    this.db.close();
  }
}
