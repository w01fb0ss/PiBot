import type { MemoryGraphEdgeKind } from "@pibot/protocol-base";

export interface GraphFact {
  id: string;
  text: string;
  normalized: string;
  condition: string | null;
  supersedesId: string | null;
  supersededById: string | null;
  archived: boolean;
  references: string[];
  vector?: Float32Array;
}

export interface ComputedEdge {
  sourceId: string;
  targetId: string;
  kind: MemoryGraphEdgeKind;
  weight: number;
}

export interface ComputedGraph {
  edges: ComputedEdge[];
  communities: Array<{ members: string[]; name: string }>;
}

function terms(text: string) {
  // Trigrams mirror FTS's tokenizer. Whole Latin words keep the community name readable.
  const result = new Set<string>();
  for (const word of (text.match(/[\p{L}\p{N}]+/gu) ?? []).slice(0, 120)) {
    if (!/\p{Script=Han}/u.test(word)) {
      if (word.length >= 3) result.add(word.slice(0, 30));
      continue;
    }
    const chars = Array.from(word).slice(0, 90);
    for (let i = 0; i + 1 < chars.length; i++) result.add(chars.slice(i, i + 2).join(""));
  }
  return [...result].slice(0, 120);
}

export function cosine(left: Float32Array, right: Float32Array) {
  if (left.length !== right.length) return -1;
  let score = 0;
  for (let i = 0; i < left.length; i++) score += (left[i] ?? 0) * (right[i] ?? 0);
  return Math.min(1, score);
}

const negative = /(^|\b)(never|don't|do not|avoid|must not)\b|不要|禁止|不应|不得/iu;
function potentialConflict(a: GraphFact, b: GraphFact) {
  if (a.normalized === b.normalized) return false;
  return (
    negative.test(a.text) !== negative.test(b.text) ||
    (!!a.condition && !!b.condition && a.condition !== b.condition)
  );
}

export function computeGraph(
  facts: GraphFact[],
  together: Array<[string, string, number]>,
): ComputedGraph {
  const edges: ComputedEdge[] = [];
  const seen = new Set<string>();
  const known = new Map(facts.map((fact) => [fact.id, fact]));
  const live = facts.filter((fact) => !fact.archived);
  const roots = new Map(facts.map((fact) => [fact.id, fact.id]));
  const root = (id: string): string => {
    let parent = roots.get(id) ?? id;
    while (parent !== (roots.get(parent) ?? parent)) parent = roots.get(parent) ?? parent;
    roots.set(id, parent);
    return parent;
  };
  const connect = (
    sourceId: string,
    targetId: string,
    kind: MemoryGraphEdgeKind,
    weight: number,
  ) => {
    if (!known.has(sourceId) || !known.has(targetId) || sourceId === targetId) return;
    const key = [sourceId, targetId, kind].join("/");
    if (seen.has(key)) return;
    seen.add(key);
    edges.push({ sourceId, targetId, kind, weight });
    if (kind !== "ownership" && kind !== "conflict") {
      const a = root(sourceId);
      const b = root(targetId);
      if (a > b) roots.set(a, b);
      else if (b > a) roots.set(b, a);
    }
  };
  for (const fact of facts) {
    if (fact.supersedesId) connect(fact.id, fact.supersedesId, "revision", 1);
    if (fact.supersededById) connect(fact.supersededById, fact.id, "revision", 1);
  }
  for (const [a, b, count] of together) connect(a, b, "co_used", Math.min(1, count / 5));
  const groupsByTerm = new Map<string, string[]>();
  const byReference = new Map<string, string>();
  const noteTerms = new Map(live.map((fact) => [fact.id, terms(fact.normalized)]));
  for (const [index, fact] of live.entries()) {
    const neighbor = live[index - 1];
    if (neighbor) connect(neighbor.id, fact.id, "ownership", 0.15);
    for (const reference of fact.references) {
      const first = byReference.get(reference);
      if (first) connect(first, fact.id, "source", 0.75);
      else byReference.set(reference, fact.id);
    }
    for (const term of noteTerms.get(fact.id) ?? []) {
      const bucket = groupsByTerm.get(term) ?? [];
      bucket.push(fact.id);
      groupsByTerm.set(term, bucket);
    }
  }
  for (const fact of live) {
    const overlaps = new Map<string, number>();
    for (const term of noteTerms.get(fact.id) ?? []) {
      const bucket = groupsByTerm.get(term) ?? [];
      // Common words cannot turn a broad scope into a dense hairball.
      if (bucket.length > Math.max(12, live.length / 3)) continue;
      for (const id of bucket) if (id > fact.id) overlaps.set(id, (overlaps.get(id) ?? 0) + 1);
    }
    const ranked = [...overlaps]
      .map(([id, common]) => {
        const union =
          (noteTerms.get(id)?.length ?? 0) + (noteTerms.get(fact.id)?.length ?? 0) - common;
        return { id, score: common > 1 ? common / Math.max(1, union) : 0 };
      })
      .filter(({ score }) => score >= 0.22)
      .sort((a, b) => b.score - a.score || a.id.localeCompare(b.id));
    for (const { id, score } of ranked.slice(0, 5)) {
      connect(fact.id, id, "lexical", score);
      const candidate = known.get(id);
      if (candidate && potentialConflict(fact, candidate)) connect(fact.id, id, "conflict", score);
    }
    if (!fact.vector) continue;
    const vector = fact.vector;
    // Each notebook has a fixed active-note quota. Never compare across notebook boundaries.
    const similar = live
      .flatMap((other) => {
        if (other.id <= fact.id || !other.vector) return [];
        const score = cosine(vector, other.vector);
        return score >= 0.55 ? [{ other, score }] : [];
      })
      .sort((a, b) => b.score - a.score || a.other.id.localeCompare(b.other.id));
    for (const { other, score } of similar.slice(0, 5)) {
      connect(fact.id, other.id, "semantic", score);
      if (potentialConflict(fact, other)) connect(fact.id, other.id, "conflict", score);
    }
  }
  const groups = new Map<string, string[]>();
  for (const fact of facts) {
    const id = root(fact.id);
    const list = groups.get(id) ?? [];
    list.push(fact.id);
    groups.set(id, list);
  }
  const communities = [...groups.values()]
    .filter((list) => list.length >= 2)
    .map((members) => {
      const counts = new Map<string, number>();
      for (const id of members) {
        for (const word of noteTerms.get(id) ?? []) counts.set(word, (counts.get(word) ?? 0) + 1);
      }
      const words = [...counts]
        .sort(([a, n], [b, m]) => m - n || a.localeCompare(b))
        .slice(0, 3)
        .map(([word]) => word);
      const fallback =
        known
          .get(members[0] ?? "")
          ?.text.trim()
          .slice(0, 40) || "…";
      return { members, name: words.join(" · ") || fallback };
    });
  return { edges, communities };
}
