/** A skill inside a skill-only plugin package that nobody was given yet. */
export interface PackagedSkillRow {
  key: string;
  installationId: string;
  name: string;
  description: string;
  /** Where the skill sits in the package; absent when the package's skill list could not be
   * read and the row stands for the whole package. */
  path?: string;
  packageName: string;
}

export type MergedSkillRow<T> =
  | { kind: "catalog"; item: T }
  | { kind: "package"; row: PackagedSkillRow };

/** The skills catalog is ordered by SQLite's `lower(name)`, which folds ASCII letters only. */
export const catalogSortKey = (name: string) =>
  name.replace(/[A-Z]/g, (letter) => letter.toLowerCase());

/** The catalog's search looks in the name and the description; packaged rows follow it. */
export function matchesSkillQuery(row: PackagedSkillRow, query: string) {
  const needle = query.trim().toLowerCase();
  return (
    !needle ||
    row.name.toLowerCase().includes(needle) ||
    row.description.toLowerCase().includes(needle)
  );
}

export function sortPackagedRows(rows: PackagedSkillRow[]) {
  return rows
    .map((row) => ({ row, sortKey: catalogSortKey(row.name) }))
    .sort((a, b) =>
      a.sortKey < b.sortKey
        ? -1
        : a.sortKey > b.sortKey
          ? 1
          : a.row.key < b.row.key
            ? -1
            : a.row.key > b.row.key
              ? 1
              : 0,
    );
}

/**
 * Puts each packaged row on the catalog page that covers its place in the catalog's order, so one
 * pager walks both lists and every row shows on exactly one page. `after` is the sort key of the
 * previous page's last row: null on the first page, undefined when it is not known (the page's
 * own first row is the bound then).
 */
export function mergeSkillPage<T extends { name: string }>(
  items: readonly T[],
  rows: ReturnType<typeof sortPackagedRows>,
  bounds: { after: string | null | undefined; last: boolean },
): MergedSkillRow<T>[] {
  const first = items[0];
  const lastItem = items.at(-1);
  const firstKey = first ? catalogSortKey(first.name) : undefined;
  const lastKey = lastItem ? catalogSortKey(lastItem.name) : undefined;
  const mine = rows.filter(({ sortKey }) => {
    const fromStart =
      bounds.after === null
        ? true
        : bounds.after !== undefined
          ? sortKey > bounds.after
          : firstKey === undefined || sortKey >= firstKey;
    return fromStart && (bounds.last || lastKey === undefined || sortKey <= lastKey);
  });
  const merged: MergedSkillRow<T>[] = [];
  let next = 0;
  for (const item of items) {
    const key = catalogSortKey(item.name);
    while (next < mine.length && (mine[next]?.sortKey ?? "") < key) {
      const entry = mine[next++];
      if (entry) merged.push({ kind: "package", row: entry.row });
    }
    merged.push({ kind: "catalog", item });
  }
  for (; next < mine.length; next++) {
    const entry = mine[next];
    if (entry) merged.push({ kind: "package", row: entry.row });
  }
  return merged;
}
