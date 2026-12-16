import { describe, expect, it } from 'vitest';
import { MAX_OPEN_POLLS_PER_MEMBER, canManagePoll } from './polls';

describe('canManagePoll', () => {
  it('lets the creator close their own poll', () => {
    expect(canManagePoll('creator', 'creator', false)).toBe(true);
  });

  it('stops other members closing someone else’s poll', () => {
    expect(canManagePoll('creator', 'someone-else', false)).toBe(false);
  });

  it('lets staff close any poll', () => {
    expect(canManagePoll('creator', 'a-mod', true)).toBe(true);
  });
});

describe('MAX_OPEN_POLLS_PER_MEMBER', () => {
  it('is a small positive limit', () => {
    expect(MAX_OPEN_POLLS_PER_MEMBER).toBeGreaterThan(0);
    expect(MAX_OPEN_POLLS_PER_MEMBER).toBeLessThanOrEqual(5);
  });
});
