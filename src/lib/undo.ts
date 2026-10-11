import { db } from "./db";

/*
 * What a delete takes with it, and how to put it back. A row's delete cascades through the schema's
 * foreign keys: ON DELETE CASCADE rows go with it (a project's metric readings and experiments),
 * ON DELETE SET NULL rows stay but lose the link (its tasks). A snapshot keeps both, so an approved
 * delete can be undone exactly: the rows come back with their ids, and the links are restored on
 * the rows that are still unlinked.
 */

type Row = Record<string, unknown>;

export type DeleteSnapshot = {
  /** The row and everything its delete cascades to, parents first. */
  rows: { table: string; row: Row }[];
  /** Rows whose `column` pointed at `value` and is set to null by the delete. */
  links: { table: string; column: string; value: number; ids: number[] }[];
};

const IDENT = /^[a-z_][a-z0-9_]*$/;

function tables(): string[] {
  return (db().prepare(`SELECT name FROM sqlite_master WHERE type = 'table' AND name NOT LIKE 'sqlite_%'`).all() as { name: string }[])
    .map((t) => t.name)
    .filter((t) => IDENT.test(t));
}

function columns(table: string): string[] {
  return (db().prepare(`PRAGMA table_info(${table})`).all() as { name: string }[]).map((c) => c.name);
}

/** Every foreign key that points at `table`: where it lives and what a delete does to it. */
function referencesTo(table: string): { table: string; column: string; onDelete: string }[] {
  const out: { table: string; column: string; onDelete: string }[] = [];
  for (const t of tables()) {
    const fks = db().prepare(`PRAGMA foreign_key_list(${t})`).all() as { table: string; from: string; on_delete: string }[];
    for (const fk of fks) if (fk.table === table && IDENT.test(fk.from)) out.push({ table: t, column: fk.from, onDelete: fk.on_delete.toUpperCase() });
  }
  return out;
}

function collect(table: string, row: Row, snap: DeleteSnapshot) {
  snap.rows.push({ table, row });
  const id = row.id;
  if (typeof id !== "number") return;
  for (const ref of referencesTo(table)) {
    if (ref.onDelete === "CASCADE") {
      for (const child of db().prepare(`SELECT * FROM ${ref.table} WHERE ${ref.column} = ?`).all(id) as Row[]) collect(ref.table, child, snap);
    } else if (ref.onDelete === "SET NULL" && columns(ref.table).includes("id")) {
      const ids = (db().prepare(`SELECT id FROM ${ref.table} WHERE ${ref.column} = ?`).all(id) as { id: number }[]).map((r) => r.id);
      if (ids.length) snap.links.push({ table: ref.table, column: ref.column, value: id, ids });
    }
  }
}

/** The row `id` of `table` and everything deleting it would take or unlink; null when it doesn't exist. */
export function snapshotForDelete(table: string, id: number): DeleteSnapshot | null {
  if (!IDENT.test(table)) return null;
  const row = db().prepare(`SELECT * FROM ${table} WHERE id = ?`).get(id) as Row | undefined;
  if (!row) return null;
  const snap: DeleteSnapshot = { rows: [], links: [] };
  collect(table, row, snap);
  return snap;
}

/**
 * What deleting the row would do, per table: rows deleted with it (not counting the row itself)
 * and rows that stay but lose their link to it.
 */
export function deleteImpact(table: string, id: number): { deleted: Record<string, number>; unlinked: Record<string, number> } {
  const snap = snapshotForDelete(table, id);
  const deleted: Record<string, number> = {};
  const unlinked: Record<string, number> = {};
  if (!snap) return { deleted, unlinked };
  for (const { table: t } of snap.rows.slice(1)) deleted[t] = (deleted[t] ?? 0) + 1;
  for (const l of snap.links) unlinked[l.table] = (unlinked[l.table] ?? 0) + l.ids.length;
  return { deleted, unlinked };
}

/**
 * Puts a deleted row back from its snapshot, in one transaction: the rows with their ids, then the
 * links, only on rows that are still unlinked (a link the person set since is theirs). Throws when
 * a row can't come back (its id was taken, or something it pointed at is gone); nothing changes then.
 */
export function restoreDeleted(snap: DeleteSnapshot): void {
  const known = new Set(tables());
  db().transaction(() => {
    for (const { table, row } of snap.rows) {
      if (!known.has(table)) throw new Error(`unknown table ${table}`);
      const cols = new Set(columns(table));
      const keys = Object.keys(row).filter((k) => cols.has(k));
      db()
        .prepare(`INSERT INTO ${table} (${keys.join(", ")}) VALUES (${keys.map(() => "?").join(", ")})`)
        .run(...keys.map((k) => row[k]));
    }
    for (const l of snap.links) {
      if (!known.has(l.table) || !columns(l.table).includes(l.column)) continue;
      const relink = db().prepare(`UPDATE ${l.table} SET ${l.column} = ? WHERE id = ? AND ${l.column} IS NULL`);
      for (const id of l.ids) relink.run(l.value, id);
    }
  })();
}
