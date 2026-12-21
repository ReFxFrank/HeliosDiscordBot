import { createServer, type AddressInfo, type Server, type Socket } from 'node:net';
import { afterEach, describe, expect, it } from 'vitest';
import {
  buildStatusRequest,
  decodeStatusResponse,
  decodeVarInt,
  encodePacket,
  encodeString,
  encodeVarInt,
  parseStatusJson,
  pingMinecraftServer,
} from './minecraft-ping';

const UUID = '069a79f4-44e9-4726-a5be-fca90e38aaf5';

/** A status response packet carrying `json` (a string, sent as-is). */
function statusPacket(json: string): Buffer {
  return encodePacket(0x00, encodeString(json));
}

const STATUS = JSON.stringify({
  version: { name: '1.21.1', protocol: 767 },
  players: {
    max: 20,
    online: 3,
    sample: [
      { name: 'Notch', id: UUID },
      { name: 'NoHead', id: 'not-a-uuid' },
      { name: '§7and 1 more', id: '00000000-0000-0000-0000-000000000000' },
    ],
  },
  description: { text: 'A Minecraft Server' },
});

describe('VarInt', () => {
  it('encodes the protocol wiki examples', () => {
    const cases: [number, number[]][] = [
      [0, [0x00]],
      [1, [0x01]],
      [127, [0x7f]],
      [128, [0x80, 0x01]],
      [255, [0xff, 0x01]],
      [25565, [0xdd, 0xc7, 0x01]],
      [2097151, [0xff, 0xff, 0x7f]],
      [2147483647, [0xff, 0xff, 0xff, 0xff, 0x07]],
      [-1, [0xff, 0xff, 0xff, 0xff, 0x0f]],
      [-2147483648, [0x80, 0x80, 0x80, 0x80, 0x08]],
    ];
    for (const [value, bytes] of cases) {
      expect([...encodeVarInt(value)], String(value)).toEqual(bytes);
      expect(decodeVarInt(Uint8Array.from(bytes))).toEqual({ ok: true, value, size: bytes.length });
    }
  });

  it('refuses non-int32 values', () => {
    expect(() => encodeVarInt(2 ** 31)).toThrow(RangeError);
    expect(() => encodeVarInt(1.5)).toThrow(RangeError);
  });

  it('reports truncated and over-long input', () => {
    expect(decodeVarInt(Uint8Array.from([]))).toEqual({ ok: false, reason: 'incomplete' });
    expect(decodeVarInt(Uint8Array.from([0x80, 0x80]))).toEqual({
      ok: false,
      reason: 'incomplete',
    });
    expect(decodeVarInt(Uint8Array.from([0xff, 0xff, 0xff, 0xff, 0xff, 0x01]))).toEqual({
      ok: false,
      reason: 'too-long',
    });
    expect(decodeVarInt(Uint8Array.from([0x00, 0xdd, 0xc7, 0x01]), 1)).toEqual({
      ok: true,
      value: 25565,
      size: 3,
    });
  });
});

describe('buildStatusRequest', () => {
  it('frames a handshake (next state 1) then the empty status request', () => {
    const bytes = buildStatusRequest('a.b', 25565, 767);
    const expected = [
      // handshake: length 10, id 0, protocol 767 (0xff 0x05), "a.b", port 0x63dd, state 1
      0x0a, 0x00, 0xff, 0x05, 0x03, 0x61, 0x2e, 0x62, 0x63, 0xdd, 0x01,
      // status request: length 1, id 0
      0x01, 0x00,
    ];
    expect([...bytes]).toEqual(expected);
  });
});

describe('decodeStatusResponse', () => {
  it('reads a status response', () => {
    const decoded = decodeStatusResponse(statusPacket(STATUS));
    expect(decoded).toEqual({
      kind: 'ok',
      status: {
        onlineCount: 3,
        maxPlayers: 20,
        sample: [
          { name: 'Notch', uuid: UUID },
          { name: 'NoHead', uuid: null },
        ],
        version: '1.21.1',
      },
    });
  });

  it('waits for the rest of a truncated packet', () => {
    const full = statusPacket(STATUS);
    for (const cut of [0, 1, 2, 10, full.length - 1]) {
      expect(decodeStatusResponse(full.subarray(0, cut)), String(cut)).toEqual({
        kind: 'incomplete',
      });
    }
  });

  it('gives up on oversized, malformed or wrong packets', () => {
    const big = statusPacket(
      JSON.stringify({ players: { online: 1, max: 2 }, pad: 'x'.repeat(70_000) }),
    );
    expect(decodeStatusResponse(big)).toEqual({ kind: 'invalid' });
    expect(decodeStatusResponse(big.subarray(0, 100))).toEqual({ kind: 'invalid' });
    expect(decodeStatusResponse(encodePacket(0x01, encodeString(STATUS)))).toEqual({
      kind: 'invalid',
    });
    expect(decodeStatusResponse(statusPacket('{not json'))).toEqual({ kind: 'invalid' });
    expect(decodeStatusResponse(statusPacket('"a string"'))).toEqual({ kind: 'invalid' });
    expect(decodeStatusResponse(Uint8Array.from([0xff, 0xff, 0xff, 0xff, 0xff, 0x01]))).toEqual({
      kind: 'invalid',
    });
    expect(decodeStatusResponse(Uint8Array.from([0x00]))).toEqual({ kind: 'invalid' });
    // The string claims more bytes than the packet holds.
    const lying = encodePacket(0x00, encodeVarInt(500), Buffer.from('{}'));
    expect(decodeStatusResponse(lying)).toEqual({ kind: 'invalid' });
  });
});

describe('parseStatusJson', () => {
  it('copes with missing parts', () => {
    expect(parseStatusJson({})).toEqual({
      onlineCount: 0,
      maxPlayers: null,
      sample: [],
      version: null,
    });
    expect(
      parseStatusJson({
        players: { online: 'x', max: -1, sample: 'no' },
        version: { name: '§aFancy' },
      }),
    ).toEqual({
      onlineCount: 0,
      maxPlayers: null,
      sample: [],
      version: null,
    });
    expect(parseStatusJson(null)).toBeNull();
  });
});

describe('pingMinecraftServer (loopback fake server)', () => {
  let server: Server | null = null;

  afterEach(async () => {
    await new Promise<void>((resolve) => (server ? server.close(() => resolve()) : resolve()));
    server = null;
  });

  async function fake(onData: (socket: Socket, request: Buffer) => void): Promise<number> {
    server = createServer((socket) => {
      let seen = Buffer.alloc(0);
      socket.on('data', (chunk) => {
        seen = Buffer.concat([seen, chunk]);
        onData(socket, seen);
      });
      socket.on('error', () => undefined);
    });
    await new Promise<void>((resolve) => server?.listen(0, '127.0.0.1', resolve));
    return (server?.address() as AddressInfo).port;
  }

  it('reads the status, even split across chunks', async () => {
    let request: Buffer | null = null;
    const port = await fake((socket, seen) => {
      request = seen;
      if (seen.length < buildStatusRequest('127.0.0.1', 1).length) return;
      const reply = statusPacket(STATUS);
      socket.write(reply.subarray(0, 7));
      setTimeout(() => socket.write(reply.subarray(7)), 20);
    });
    const status = await pingMinecraftServer({ host: '127.0.0.1', port });
    expect(status).toMatchObject({ onlineCount: 3, maxPlayers: 20 });
    expect(request && [...(request as Buffer)]).toEqual([...buildStatusRequest('127.0.0.1', port)]);
  });

  it('returns null when the server never answers', async () => {
    const port = await fake(() => undefined);
    const started = Date.now();
    expect(await pingMinecraftServer({ host: '127.0.0.1', port }, { timeoutMs: 200 })).toBeNull();
    expect(Date.now() - started).toBeLessThan(1_500);
  });

  it('returns null when the server floods it', async () => {
    const port = await fake((socket) => {
      socket.write(Buffer.from([0xff, 0xff, 0x03])); // claims ~64 KiB
      socket.write(Buffer.alloc(70_000, 0x41));
    });
    expect(await pingMinecraftServer({ host: '127.0.0.1', port }, { maxBytes: 4_096 })).toBeNull();
  });

  it('returns null on garbage and on hang-up', async () => {
    let port = await fake((socket) => socket.end('HTTP/1.1 400 Bad Request\r\n\r\n'));
    expect(await pingMinecraftServer({ host: '127.0.0.1', port })).toBeNull();
    await new Promise<void>((resolve) => server?.close(() => resolve()));
    port = await fake((socket) => socket.destroy());
    expect(await pingMinecraftServer({ host: '127.0.0.1', port })).toBeNull();
  });

  it('returns null when nothing listens', async () => {
    const port = await fake(() => undefined);
    await new Promise<void>((resolve) => server?.close(() => resolve()));
    server = null;
    expect(await pingMinecraftServer({ host: '127.0.0.1', port })).toBeNull();
  });
});
