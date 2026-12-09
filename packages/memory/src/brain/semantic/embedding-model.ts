import { Tokenizer } from "@huggingface/tokenizers";
import { readModel, SemanticError } from "./model-file.ts";
import { normalizeVector } from "./vector-normalize.ts";

const rows = 250_000;
const dimensions = 256;

export async function loadEmbeddingModel(archive: string, signal: AbortSignal) {
  const files = await readModel(archive, signal);
  const tokenizer = files.get("tokenizer.json");
  const weights = files.get("model.safetensors");
  if (!tokenizer || !weights) throw new SemanticError("checksum");
  const processor = new Tokenizer(JSON.parse(tokenizer.toString("utf8")), { unk_token: "[UNK]" });
  const offset = 8 + Number(weights.readBigUInt64LE(0));
  if (offset !== 88 || weights.length - offset !== rows * dimensions)
    throw new SemanticError("checksum");
  const raw = new Int8Array(weights.buffer, weights.byteOffset + offset, rows * dimensions);
  return (text: string) => {
    const ids = processor.encode(text.slice(0, 8_000), { add_special_tokens: false }).ids;
    const vector = new Float32Array(dimensions);
    for (const id of ids.slice(0, 2048)) {
      if (id < 2 || id >= rows) continue;
      for (let d = 0; d < dimensions; d++)
        vector[d] = (vector[d] ?? 0) + (raw[id * dimensions + d] ?? 0);
    }
    return normalizeVector(vector);
  };
}
