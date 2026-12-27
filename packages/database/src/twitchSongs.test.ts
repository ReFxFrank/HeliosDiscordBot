import { createHmac } from 'node:crypto';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

const rows = new Map<string, string>();
const findUnique = vi.fn(
  async ({ where }: { where: { guildId_purpose: { guildId: string; purpose: string } } }) => {
    const { guildId, purpose } = where.guildId_purpose;
    const salt = rows.get(`${guildId}:${purpose}`);
    return salt ? { salt } : null;
  },
);
const upsert = vi.fn(
  async ({ create }: { create: { guildId: string; purpose: string; salt: string } }) => {
    rows.set(`${create.guildId}:${create.purpose}`, create.salt);
    return create;
  },
);

vi.mock('./index', () => ({ prisma: { overlayLink: { findUnique, upsert } } }));

const {
  clearOverlayLinkCache,
  isOverlayLinkPurpose,
  legacyLinkSecret,
  overlayLinkKey,
  overlayLinkSecret,
  resetOverlayLink,
  twitchSongKey,
  twitchSongToken,
  verifyOverlayLinkKey,
  verifyTwitchSongKey,
} = await import('./twitchSongs');

const GUILD = '123456789012345678';
const saved = { ...process.env };

/** The token exactly as links were made before resets existed. */
function originalToken(secret: string, purpose: string, guildId = GUILD): string {
  return createHmac('sha256', secret)
    .update(`twitch-songs:${purpose}:${guildId}`)
    .digest('base64url')
    .slice(0, 32);
}

beforeEach(() => {
  process.env.AUTH_SECRET = 'auth-secret';
  delete process.env.OVERLAY_LINK_SECRET;
  delete process.env.TWITCH_CLIENT_SECRET;
  rows.clear();
  clearOverlayLinkCache();
  findUnique.mockClear();
  upsert.mockClear();
});

afterEach(() => {
  process.env = { ...saved };
});

describe('original links', () => {
  it('are unchanged, so OBS sources already pasted keep working', async () => {
    const key = await overlayLinkKey(GUILD, 'tts');
    expect(key).toBe(`${GUILD}-${originalToken('auth-secret', 'tts')}`);
    expect(await verifyOverlayLinkKey(key, 'tts')).toBe(GUILD);
    expect(twitchSongKey(GUILD, 'queue')).toBe(`${GUILD}-${originalToken('auth-secret', 'queue')}`);
    expect(verifyTwitchSongKey(twitchSongKey(GUILD, 'queue'), 'queue')).toBe(GUILD);
  });

  it('still match when they were made with the Twitch client secret', async () => {
    delete process.env.AUTH_SECRET;
    process.env.TWITCH_CLIENT_SECRET = 'twitch-secret';
    const warn = vi.spyOn(console, 'warn').mockImplementation(() => undefined);
    const key = `${GUILD}-${originalToken('twitch-secret', 'player')}`;
    expect(await verifyOverlayLinkKey(key, 'player')).toBe(GUILD);
    warn.mockRestore();
  });

  it('keep their purpose: a TTS link is no player link', async () => {
    const key = await overlayLinkKey(GUILD, 'tts');
    expect(await verifyOverlayLinkKey(key, 'player')).toBeNull();
  });

  it('turn away malformed keys without asking the database', async () => {
    expect(await verifyOverlayLinkKey('nope', 'tts')).toBeNull();
    expect(await verifyOverlayLinkKey(`${GUILD}-short`, 'tts')).toBeNull();
    expect(findUnique).not.toHaveBeenCalled();
  });
});

describe('resetting a link', () => {
  it('stops the old link and starts a new one', async () => {
    const old = await overlayLinkKey(GUILD, 'tts');
    const fresh = await resetOverlayLink(GUILD, 'tts');
    expect(fresh).not.toBe(old);
    expect(await verifyOverlayLinkKey(old, 'tts')).toBeNull();
    expect(await verifyOverlayLinkKey(fresh, 'tts')).toBe(GUILD);
    expect(await overlayLinkKey(GUILD, 'tts')).toBe(fresh);
  });

  it('only touches that one overlay', async () => {
    const bonk = await overlayLinkKey(GUILD, 'bonk');
    await resetOverlayLink(GUILD, 'tts');
    expect(await verifyOverlayLinkKey(bonk, 'bonk')).toBe(GUILD);
  });

  it('makes a different link every time', async () => {
    const first = await resetOverlayLink(GUILD, 'player');
    const second = await resetOverlayLink(GUILD, 'player');
    expect(second).not.toBe(first);
    expect(await verifyOverlayLinkKey(first, 'player')).toBeNull();
  });

  it('uses OVERLAY_LINK_SECRET when set, and never the Twitch client secret', () => {
    process.env.OVERLAY_LINK_SECRET = 'links';
    expect(overlayLinkSecret()).toBe('links');
    delete process.env.OVERLAY_LINK_SECRET;
    expect(overlayLinkSecret()).toBe('auth-secret');
    delete process.env.AUTH_SECRET;
    process.env.TWITCH_CLIENT_SECRET = 'twitch-secret';
    expect(() => overlayLinkSecret()).toThrow();
    expect(() => twitchSongToken(GUILD, 'tts', 'salt')).toThrow();
  });

  it('keeps original links on the old key even with a dedicated secret set', async () => {
    process.env.OVERLAY_LINK_SECRET = 'links';
    expect(legacyLinkSecret()).toBe('auth-secret');
    const key = `${GUILD}-${originalToken('auth-secret', 'counters')}`;
    expect(await verifyOverlayLinkKey(key, 'counters')).toBe(GUILD);
  });
});

describe('isOverlayLinkPurpose', () => {
  it('knows the resettable links only', () => {
    expect(isOverlayLinkPurpose('tts')).toBe(true);
    expect(isOverlayLinkPurpose('rewards')).toBe(true);
    expect(isOverlayLinkPurpose('alerts')).toBe(true);
    expect(isOverlayLinkPurpose('frogs')).toBe(true);
    expect(isOverlayLinkPurpose('queue')).toBe(false);
    expect(isOverlayLinkPurpose('x')).toBe(false);
  });
});
