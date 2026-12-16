import { describe, expect, it } from 'vitest';
import { botEnvSchema, parseEnv } from './env';

const BASE = {
  DATABASE_URL: 'postgresql://refx:refx@localhost:5432/refx',
  REDIS_URL: 'redis://localhost:6379',
  DISCORD_TOKEN: 'token',
  DISCORD_CLIENT_ID: '123',
};
const KEY = 'k'.repeat(64);

describe('botEnvSchema', () => {
  it('needs no REFX_GUILD_ID when the whitelist API is off', () => {
    expect(() => parseEnv(botEnvSchema, BASE)).not.toThrow();
    expect(() => parseEnv(botEnvSchema, { ...BASE, REFX_GUILD_ID: 'anything' })).not.toThrow();
  });

  it('requires a guild id when FIVEM_API_KEY is set', () => {
    expect(() => parseEnv(botEnvSchema, { ...BASE, FIVEM_API_KEY: KEY })).toThrow(/REFX_GUILD_ID/);
    expect(() =>
      parseEnv(botEnvSchema, { ...BASE, FIVEM_API_KEY: KEY, REFX_GUILD_ID: '' }),
    ).toThrow(/REFX_GUILD_ID/);
    expect(() =>
      parseEnv(botEnvSchema, { ...BASE, FIVEM_API_KEY: KEY, REFX_GUILD_ID: 'refx' }),
    ).toThrow(/REFX_GUILD_ID/);
  });

  it('accepts the live FiveM setup', () => {
    const env = parseEnv(botEnvSchema, {
      ...BASE,
      FIVEM_API_KEY: KEY,
      REFX_GUILD_ID: '1005197251225858180',
    });
    expect(env.REFX_GUILD_ID).toBe('1005197251225858180');
    expect(env.FIVEM_API_PORT).toBe(30125);
    expect(env.OWNER_IDS).toEqual([]);
  });
});
