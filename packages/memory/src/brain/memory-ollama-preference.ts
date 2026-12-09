import type { DatabaseSync } from "node:sqlite";
import { z } from "zod";

const key = "memoryDreamOllamaModel";
const tag = z
  .string()
  .min(1)
  .max(256)
  .regex(/^[\w.-]+(?:\/[\w.-]+)?(?::[\w.-]+)?$/u);

export function memoryOllamaModel(db: DatabaseSync) {
  const row = db.prepare("SELECT value FROM settings WHERE key=? AND json_valid(value)").get(key);
  return row ? tag.safeParse(JSON.parse(String(row.value))).data : undefined;
}

export function setMemoryOllamaModel(db: DatabaseSync, model: string) {
  db.prepare(
    "INSERT INTO settings(key,value) VALUES (?,?) ON CONFLICT(key) DO UPDATE SET value=excluded.value",
  ).run(key, JSON.stringify(tag.parse(model)));
}
