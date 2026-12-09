import { readFile } from "node:fs/promises";
import { fileURLToPath } from "node:url";

// Compiled ESM keeps static imports at the start of a line. Only package-relative JavaScript is
// followed: bare specifiers cannot be resolved from here the way the importing file would, and
// JSON needs import attributes; both still load, just inside the stage that imports them.
const RELATIVE_STATIC_IMPORT =
  /^(?:import|export)\b[^;]*?\bfrom\s*["'](\.{1,2}\/[^"']+\.m?js)["']|^import\s*["'](\.{1,2}\/[^"']+\.m?js)["']/gm;

/**
 * Modules of each entry's package-internal static graph, in an order in which importing them
 * one at a time evaluates the graph exactly as importing the entry would. Files are read off the
 * main thread; the result is plain URLs and holds no content.
 *
 * Only the root of each import cycle is listed: entering a cycle anywhere else would change
 * which of its members is evaluated first, and with it which bindings are still uninitialised.
 */
export async function moduleImportStages(entries: readonly string[]): Promise<string[]> {
  const edges = new Map<string, string[]>();
  let frontier = [...new Set(entries)];
  const queued = new Set(frontier);
  while (frontier.length) {
    const next: string[] = [];
    await Promise.all(
      frontier.map(async (url) => {
        const text = await readFile(fileURLToPath(url), "utf8");
        const deps = Array.from(
          text.matchAll(RELATIVE_STATIC_IMPORT),
          (match) => new URL(match[1] ?? match[2] ?? "", url).href,
        );
        edges.set(url, deps);
        for (const dep of deps)
          if (!queued.has(dep)) {
            queued.add(dep);
            next.push(dep);
          }
      }),
    );
    frontier = next;
  }
  return cycleRootsInEvaluationOrder(entries, edges);
}

/**
 * Tarjan's strongly connected components over the same depth-first order the ESM loader uses
 * (entries in order, then each file's imports in statement order). A component completes when
 * its root does, which is when the loader would evaluate it.
 */
function cycleRootsInEvaluationOrder(
  entries: readonly string[],
  edges: ReadonlyMap<string, readonly string[]>,
) {
  const order = new Map<string, number>();
  const low = new Map<string, number>();
  const stack: string[] = [];
  const onStack = new Set<string>();
  const roots: string[] = [];
  const visit = (url: string) => {
    const index = order.size;
    order.set(url, index);
    low.set(url, index);
    stack.push(url);
    onStack.add(url);
    for (const dep of edges.get(url) ?? []) {
      if (!order.has(dep)) {
        visit(dep);
        low.set(url, Math.min(low.get(url) ?? index, low.get(dep) ?? index));
      } else if (onStack.has(dep))
        low.set(url, Math.min(low.get(url) ?? index, order.get(dep) ?? index));
    }
    if (low.get(url) !== index) return;
    let member: string | undefined;
    do {
      member = stack.pop();
      if (member) onStack.delete(member);
    } while (member && member !== url);
    roots.push(url);
  };
  for (const entry of entries) if (!order.has(entry)) visit(entry);
  return roots;
}
