import { SemanticError } from "./model-file.ts";

export function normalizeVector(values: ArrayLike<number>) {
  const vector = Float32Array.from(values);
  let square = 0;
  for (const value of vector) square += value * value;
  const norm = Math.sqrt(square);
  if (!Number.isFinite(norm)) throw new SemanticError("index");
  if (norm > 0) for (let i = 0; i < vector.length; i++) vector[i] = (vector[i] ?? 0) / norm;
  return vector;
}
