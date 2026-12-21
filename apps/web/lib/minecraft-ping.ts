import { connect } from 'node:net';
import { z } from 'zod';
import {
  hasUnsafeText,
  isMinecraftName,
  normalizeMinecraftUuid,
  type MinecraftPingStatus,
} from './minecraft-feed';

/**
 * Minecraft Server List Ping (the modern protocol, 1.7+): the fallback the
 * /minecraft page uses when the stats feed is missing or stale. One TCP
 * connection: handshake (next state = status), status request, read one
 * status response, hang up. No login, no ping/pong round trip.
 *
 * The packet helpers are pure (Uint8Array/Buffer in, values out) so they can
 * be unit tested; pingMinecraftServer is the only part that touches the
 * network. Server only.
 *
 * Framing: every packet is VarInt(length of the rest) + VarInt(packet id) +
 * payload. A VarInt is 1–5 bytes, 7 bits each, least significant group first,
 * the top bit set on every byte but the last.
 */

/** Longest the whole ping (DNS + connect + reply) may take. */
export const PING_TIMEOUT_MS = 1_500;
/** Most bytes read from the server before giving up on it. */
export const PING_MAX_BYTES = 64 * 1024;
/** Protocol number sent in the handshake (1.21.1). Status replies don't depend on it. */
export const PING_PROTOCOL_VERSION = 767;

export interface MinecraftPingTarget {
  host: string;
  port: number;
}

export type VarIntRead =
  { ok: true; value: number; size: number } | { ok: false; reason: 'incomplete' | 'too-long' };

/** A 32-bit integer as a VarInt (negative numbers take 5 bytes, as in the protocol). */
export function encodeVarInt(value: number): Buffer {
  if (!Number.isInteger(value) || value < -0x8000_0000 || value > 0x7fff_ffff) {
    throw new RangeError(`not a 32-bit integer: ${value}`);
  }
  let v = value >>> 0;
  const bytes: number[] = [];
  do {
    let byte = v & 0x7f;
    v >>>= 7;
    if (v !== 0) byte |= 0x80;
    bytes.push(byte);
  } while (v !== 0);
  return Buffer.from(bytes);
}

/** Read a VarInt at `offset`: its value and byte length, or why not. */
export function decodeVarInt(bytes: Uint8Array, offset: number = 0): VarIntRead {
  let result = 0;
  for (let i = 0; i < 5; i++) {
    const at = offset + i;
    if (at >= bytes.length) return { ok: false, reason: 'incomplete' };
    const byte = bytes[at] as number;
    result |= (byte & 0x7f) << (7 * i);
    if ((byte & 0x80) === 0) return { ok: true, value: result | 0, size: i + 1 };
  }
  return { ok: false, reason: 'too-long' };
}

/** A protocol String: VarInt byte length + UTF-8. */
export function encodeString(text: string): Buffer {
  const utf8 = Buffer.from(text, 'utf8');
  return Buffer.concat([encodeVarInt(utf8.length), utf8]);
}

/** One framed packet: length, id, payload. */
export function encodePacket(id: number, ...payload: Uint8Array[]): Buffer {
  const body = Buffer.concat([encodeVarInt(id), ...payload]);
  return Buffer.concat([encodeVarInt(body.length), body]);
}

/** Handshake (next state 1 = status) followed by the empty status request. */
export function buildStatusRequest(
  host: string,
  port: number,
  protocol: number = PING_PROTOCOL_VERSION,
): Buffer {
  const portBytes = Buffer.alloc(2);
  portBytes.writeUInt16BE(port);
  const handshake = encodePacket(
    0x00,
    encodeVarInt(protocol),
    encodeString(host),
    portBytes,
    encodeVarInt(1),
  );
  return Buffer.concat([handshake, encodePacket(0x00)]);
}

const statusSchema = z.object({
  version: z
    .object({ name: z.string().max(128).nullish().catch(null) })
    .nullish()
    .catch(null),
  players: z
    .object({
      max: z.number().int().nonnegative().max(1_000_000).nullish().catch(null),
      online: z.number().int().nonnegative().max(1_000_000).catch(0),
      sample: z.unknown().optional(),
    })
    .nullish()
    .catch(null),
});

/** The status JSON's useful parts, or null when it isn't a status object. */
export function parseStatusJson(json: unknown): MinecraftPingStatus | null {
  const parsed = statusSchema.safeParse(json);
  if (!parsed.success) return null;
  const { players, version } = parsed.data;
  const rawSample = Array.isArray(players?.sample) ? players.sample.slice(0, 50) : [];
  const sample: MinecraftPingStatus['sample'] = [];
  const seen = new Set<string>();
  for (const entry of rawSample) {
    if (!entry || typeof entry !== 'object') continue;
    const { name, id } = entry as { name?: unknown; id?: unknown };
    // Servers that hide their list fill the sample with made-up lines
    // (colour codes, spaces, an all-zero id): those fail the name check.
    if (!isMinecraftName(name) || seen.has(name.toLowerCase())) continue;
    seen.add(name.toLowerCase());
    sample.push({ name, uuid: normalizeMinecraftUuid(id) });
  }
  const label = version?.name?.trim();
  return {
    onlineCount: players?.online ?? 0,
    maxPlayers: players?.max ?? null,
    sample,
    version: label && !hasUnsafeText(label) ? label.slice(0, 64) : null,
  };
}

export type StatusDecode =
  | { kind: 'ok'; status: MinecraftPingStatus }
  /** Not all of the packet has arrived yet. */
  | { kind: 'incomplete' }
  /** Not a status response (or too big): give up. */
  | { kind: 'invalid' };

/** Decode the status response packet at the start of `bytes`. */
export function decodeStatusResponse(
  bytes: Uint8Array,
  maxBytes: number = PING_MAX_BYTES,
): StatusDecode {
  const length = decodeVarInt(bytes, 0);
  if (!length.ok) return { kind: length.reason === 'incomplete' ? 'incomplete' : 'invalid' };
  if (length.value <= 0 || length.size + length.value > maxBytes) return { kind: 'invalid' };
  if (bytes.length < length.size + length.value) return { kind: 'incomplete' };
  const body = Buffer.from(bytes.buffer, bytes.byteOffset + length.size, length.value);
  const id = decodeVarInt(body, 0);
  if (!id.ok || id.value !== 0x00) return { kind: 'invalid' };
  const textLength = decodeVarInt(body, id.size);
  if (!textLength.ok || textLength.value < 0) return { kind: 'invalid' };
  const start = id.size + textLength.size;
  if (start + textLength.value > body.length) return { kind: 'invalid' };
  let json: unknown;
  try {
    json = JSON.parse(body.toString('utf8', start, start + textLength.value));
  } catch {
    return { kind: 'invalid' };
  }
  const status = parseStatusJson(json);
  return status ? { kind: 'ok', status } : { kind: 'invalid' };
}

/**
 * Ask a Minecraft server for its status. Resolves null (never rejects) when
 * it doesn't answer in time, answers with something else, sends more than
 * `maxBytes`, or the connection fails.
 */
export function pingMinecraftServer(
  target: MinecraftPingTarget,
  {
    timeoutMs = PING_TIMEOUT_MS,
    maxBytes = PING_MAX_BYTES,
  }: { timeoutMs?: number; maxBytes?: number } = {},
): Promise<MinecraftPingStatus | null> {
  return new Promise((resolve) => {
    let settled = false;
    let received = Buffer.alloc(0);
    let socket: ReturnType<typeof connect> | null = null;
    const finish = (status: MinecraftPingStatus | null) => {
      if (settled) return;
      settled = true;
      clearTimeout(timer);
      socket?.destroy();
      resolve(status);
    };
    const timer = setTimeout(() => finish(null), timeoutMs);
    try {
      socket = connect({ host: target.host, port: target.port });
    } catch {
      finish(null);
      return;
    }
    socket.on('connect', () => {
      socket?.write(buildStatusRequest(target.host, target.port));
    });
    socket.on('data', (chunk: Buffer) => {
      if (settled) return;
      if (received.length + chunk.length > maxBytes) return finish(null);
      received = Buffer.concat([received, chunk]);
      const decoded = decodeStatusResponse(received, maxBytes);
      if (decoded.kind === 'ok') finish(decoded.status);
      else if (decoded.kind === 'invalid') finish(null);
    });
    socket.on('error', () => finish(null));
    socket.on('close', () => finish(null));
  });
}
