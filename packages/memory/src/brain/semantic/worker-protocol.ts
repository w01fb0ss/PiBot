import type { MemoryOwner } from "@pibot/protocol-base";
import type { RankedMemory } from "../memory-recall.ts";
import type { SemanticFailure } from "./model-file.ts";

export interface Work {
  load: { input: { archive: string }; output: true };
  index: { input: { database: string }; output: boolean };
  rank: {
    input: { database: string; owners: readonly MemoryOwner[]; query: string };
    output: RankedMemory[];
  };
  refreshGraph: { input: { database: string; semantic: boolean }; output: boolean };
  close: { input: Record<string, never>; output: true };
}

export type WorkRequest = {
  [Kind in keyof Work]: { kind: Kind; serial: number; input: Work[Kind]["input"] };
}[keyof Work];
export type WorkResponse =
  | { serial: number; result: Work[keyof Work]["output"] }
  | { serial: number; error: SemanticFailure };
