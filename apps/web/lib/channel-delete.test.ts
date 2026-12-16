import { describe, expect, it } from 'vitest';
import { MAX_CHANNELS_PER_CALL, pickDeletableChannels } from './channel-delete';

const OURS = new Set(['111111111111111111', '222222222222222222', '333333333333333333']);

describe('pickDeletableChannels', () => {
  it('passes the guild’s own channels through, deduped', () => {
    const pick = pickDeletableChannels(
      ['111111111111111111', '222222222222222222', '111111111111111111'],
      OURS,
    );
    expect(pick).toEqual({ ok: true, ids: ['111111111111111111', '222222222222222222'] });
  });

  it('refuses the whole call when any channel belongs to another server', () => {
    const pick = pickDeletableChannels(['111111111111111111', '999999999999999999'], OURS);
    expect(pick.ok).toBe(false);
  });

  it('refuses path tricks that would hit other Discord endpoints', () => {
    for (const evil of [
      '../guilds/1569957462147080303/members/222222222222222222',
      '%2e%2e/guilds/1/roles/2',
      '111111111111111111/messages/1',
      '111111111111111111?x=1',
      ' 111111111111111111',
    ]) {
      expect(pickDeletableChannels([evil], new Set([...OURS, evil])).ok).toBe(false);
    }
  });

  it('refuses non-strings and non-arrays', () => {
    // A snowflake sent as a number (losing precision) is exactly what's being refused.
    // eslint-disable-next-line no-loss-of-precision
    expect(pickDeletableChannels([111111111111111111], OURS).ok).toBe(false);
    expect(pickDeletableChannels('111111111111111111', OURS).ok).toBe(false);
    expect(pickDeletableChannels(null, OURS).ok).toBe(false);
  });

  it('needs at least one channel and caps the batch', () => {
    expect(pickDeletableChannels([], OURS).ok).toBe(false);
    expect(pickDeletableChannels(['', null], OURS).ok).toBe(false);
    const many = Array.from({ length: MAX_CHANNELS_PER_CALL + 1 }, (_, i) =>
      String(100000000000000000n + BigInt(i)),
    );
    expect(pickDeletableChannels(many, new Set(many)).ok).toBe(false);
    expect(pickDeletableChannels(many.slice(0, MAX_CHANNELS_PER_CALL), new Set(many)).ok).toBe(
      true,
    );
  });
});
