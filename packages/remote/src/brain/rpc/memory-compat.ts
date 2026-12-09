import type { MethodResults } from "@pibot/protocol";

type Projections = { [K in keyof MethodResults]?: (value: MethodResults[K]) => void };
type Layered = { layer?: unknown };
type Counted = { referenceCount?: unknown };
type Node = { reference?: unknown };

const plain = (notes: readonly Layered[]) => {
  for (const note of notes) delete note.layer;
};

/**
 * A phone that did not ask for memory layers in `devices.self` parses memory results with the
 * strict schemas it shipped with, so the reference-layer fields are removed for it. Reference
 * notes stay in the lists: an older phone shows them as ordinary notes, which they still are.
 */
const withoutLayers: Projections = {
  "memory.list": (notes) => plain(notes),
  "bots.profile": (profile) => plain(profile.memories),
  "groups.memory.list": (value) => plain(value.memories),
  "memory.status": (value) => {
    delete (value as Counted).referenceCount;
  },
  "memory.graph.list": (value) => {
    for (const node of value.nodes as Node[]) delete node.reference;
  },
  "memory.graph.detail": (value) => {
    delete (value.memory as Layered).layer;
    plain(value.revisions);
    for (const node of value.related as Node[]) delete node.reference;
  },
};

export function projectLegacyMemoryResult<K extends keyof MethodResults>(
  method: K,
  value: MethodResults[K],
): void {
  withoutLayers[method]?.(value);
}
