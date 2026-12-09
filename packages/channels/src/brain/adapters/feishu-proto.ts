/**
 * Zero-dependency protobuf wire-format codec for Feishu/Lark Open Platform WebSocket frames
 * (`pbbp2.Frame` and `pbbp2.Header`).
 */

export const FEISHU_FRAME_CONTROL = 0;
export const FEISHU_FRAME_DATA = 1;

export interface FeishuFrameHeader {
  key: string;
  value: string;
}

export interface FeishuFrame {
  seqId: bigint;
  logId: bigint;
  service: number;
  method: number;
  headers: FeishuFrameHeader[];
  payloadEncoding?: string;
  payloadType?: string;
  payload?: Uint8Array;
  logIdNew?: string;
}

const encoder = new TextEncoder();
const decoder = new TextDecoder();

function writeVarint(out: number[], value: bigint): void {
  let v = BigInt.asUintN(64, value);
  while (v >= 0x80n) {
    out.push(Number((v & 0x7fn) | 0x80n));
    v >>= 7n;
  }
  out.push(Number(v));
}

function writeTag(out: number[], fieldNumber: number, wireType: number): void {
  writeVarint(out, BigInt((fieldNumber << 3) | wireType));
}

function writeBytes(out: number[], fieldNumber: number, bytes: Uint8Array): void {
  writeTag(out, fieldNumber, 2);
  writeVarint(out, BigInt(bytes.length));
  for (let i = 0; i < bytes.length; i++) out.push(bytes[i] as number);
}

function writeString(out: number[], fieldNumber: number, value: string): void {
  writeBytes(out, fieldNumber, encoder.encode(value));
}

function encodeHeader(header: FeishuFrameHeader): Uint8Array {
  const out: number[] = [];
  if (header.key) writeString(out, 1, header.key);
  if (header.value) writeString(out, 2, header.value);
  return new Uint8Array(out);
}

export function encodeFeishuFrame(frame: FeishuFrame): Uint8Array {
  const out: number[] = [];
  if (frame.seqId !== 0n) {
    writeTag(out, 1, 0);
    writeVarint(out, frame.seqId);
  }
  if (frame.logId !== 0n) {
    writeTag(out, 2, 0);
    writeVarint(out, frame.logId);
  }
  if (frame.service !== 0) {
    writeTag(out, 3, 0);
    writeVarint(out, BigInt(frame.service));
  }
  if (frame.method !== 0) {
    writeTag(out, 4, 0);
    writeVarint(out, BigInt(frame.method));
  }
  for (const header of frame.headers) {
    writeBytes(out, 5, encodeHeader(header));
  }
  if (frame.payloadEncoding) writeString(out, 6, frame.payloadEncoding);
  if (frame.payloadType) writeString(out, 7, frame.payloadType);
  if (frame.payload && frame.payload.length > 0) writeBytes(out, 8, frame.payload);
  if (frame.logIdNew) writeString(out, 9, frame.logIdNew);
  return new Uint8Array(out);
}

interface Reader {
  bytes: Uint8Array;
  pos: number;
  end: number;
}

function readVarint(reader: Reader): bigint {
  let result = 0n;
  let shift = 0n;
  while (reader.pos < reader.end) {
    const byte = reader.bytes[reader.pos++] as number;
    result |= BigInt(byte & 0x7f) << shift;
    if ((byte & 0x80) === 0) return result;
    shift += 7n;
    if (shift > 63n) throw new Error("feishu_proto_varint_overflow");
  }
  throw new Error("feishu_proto_truncated");
}

function readLengthDelimited(reader: Reader): Uint8Array {
  const len = Number(readVarint(reader));
  if (len < 0 || reader.pos + len > reader.end) throw new Error("feishu_proto_truncated");
  const slice = reader.bytes.subarray(reader.pos, reader.pos + len);
  reader.pos += len;
  return slice;
}

function skipField(reader: Reader, wireType: number): void {
  if (wireType === 0) {
    readVarint(reader);
  } else if (wireType === 1) {
    reader.pos += 8;
  } else if (wireType === 2) {
    const len = Number(readVarint(reader));
    reader.pos += len;
  } else if (wireType === 5) {
    reader.pos += 4;
  } else {
    throw new Error("feishu_proto_wire_type");
  }
  if (reader.pos > reader.end) throw new Error("feishu_proto_truncated");
}

function decodeHeader(bytes: Uint8Array): FeishuFrameHeader {
  const reader: Reader = { bytes, pos: 0, end: bytes.length };
  let key = "";
  let value = "";
  while (reader.pos < reader.end) {
    const tag = Number(readVarint(reader));
    const field = tag >>> 3;
    const wire = tag & 7;
    if (field === 1 && wire === 2) key = decoder.decode(readLengthDelimited(reader));
    else if (field === 2 && wire === 2) value = decoder.decode(readLengthDelimited(reader));
    else skipField(reader, wire);
  }
  return { key, value };
}

export function decodeFeishuFrame(bytes: Uint8Array): FeishuFrame {
  const reader: Reader = { bytes, pos: 0, end: bytes.length };
  const frame: FeishuFrame = {
    seqId: 0n,
    logId: 0n,
    service: 0,
    method: 0,
    headers: [],
  };
  while (reader.pos < reader.end) {
    const tag = Number(readVarint(reader));
    const field = tag >>> 3;
    const wire = tag & 7;
    if (field === 1 && wire === 0) {
      frame.seqId = readVarint(reader);
    } else if (field === 2 && wire === 0) {
      frame.logId = readVarint(reader);
    } else if (field === 3 && wire === 0) {
      frame.service = Number(BigInt.asIntN(32, readVarint(reader)));
    } else if (field === 4 && wire === 0) {
      frame.method = Number(BigInt.asIntN(32, readVarint(reader)));
    } else if (field === 5 && wire === 2) {
      frame.headers.push(decodeHeader(readLengthDelimited(reader)));
    } else if (field === 6 && wire === 2) {
      frame.payloadEncoding = decoder.decode(readLengthDelimited(reader));
    } else if (field === 7 && wire === 2) {
      frame.payloadType = decoder.decode(readLengthDelimited(reader));
    } else if (field === 8 && wire === 2) {
      frame.payload = readLengthDelimited(reader);
    } else if (field === 9 && wire === 2) {
      frame.logIdNew = decoder.decode(readLengthDelimited(reader));
    } else {
      skipField(reader, wire);
    }
  }
  return frame;
}

export function frameHeader(frame: FeishuFrame, key: string): string | undefined {
  return frame.headers.find((h) => h.key === key)?.value;
}

const CHUNK_TTL_MS = 30_000;
const MAX_PENDING_CHUNKS = 64;

/** Reassembles multi-part Feishu WebSocket data frames keyed by `message_id`. */
export class FrameChunkAssembler {
  private readonly pending = new Map<
    string,
    { sum: number; parts: (Uint8Array | undefined)[]; received: number; createdAt: number }
  >();

  combine(messageId: string, sum: number, seq: number, payload: Uint8Array): Uint8Array | null {
    if (sum <= 1) return payload;
    if (seq < 0 || seq >= sum || sum > 64) return null;
    this.prune();
    let entry = this.pending.get(messageId);
    if (!entry) {
      if (this.pending.size >= MAX_PENDING_CHUNKS) {
        const oldest = this.pending.keys().next().value;
        if (oldest !== undefined) this.pending.delete(oldest);
      }
      entry = {
        sum,
        parts: new Array<Uint8Array | undefined>(sum),
        received: 0,
        createdAt: Date.now(),
      };
      this.pending.set(messageId, entry);
    }
    if (!entry.parts[seq]) {
      entry.parts[seq] = payload;
      entry.received++;
    }
    if (entry.received < entry.sum) return null;
    this.pending.delete(messageId);
    let total = 0;
    for (const part of entry.parts) total += part?.length ?? 0;
    const merged = new Uint8Array(total);
    let offset = 0;
    for (const part of entry.parts) {
      if (!part) continue;
      merged.set(part, offset);
      offset += part.length;
    }
    return merged;
  }

  clear(): void {
    this.pending.clear();
  }

  private prune(): void {
    const now = Date.now();
    for (const [id, entry] of this.pending) {
      if (now - entry.createdAt > CHUNK_TTL_MS) this.pending.delete(id);
    }
  }
}
