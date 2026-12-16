import { describe, expect, it } from 'vitest';
import { targetsToCheck } from './social-targets';

const SAVED = { channelId: '1', mentionRoleId: '2', liveRoleId: '3' };

describe('targetsToCheck', () => {
  it('checks every target of a new alert', () => {
    expect(targetsToCheck(SAVED, null)).toEqual({
      channel: true,
      mentionRole: true,
      liveRole: true,
    });
  });

  it('checks nothing when an edit keeps the same channel and roles', () => {
    expect(targetsToCheck({ ...SAVED }, SAVED)).toEqual({
      channel: false,
      mentionRole: false,
      liveRole: false,
    });
  });

  it('checks only what changed', () => {
    expect(targetsToCheck({ ...SAVED, channelId: '9' }, SAVED)).toEqual({
      channel: true,
      mentionRole: false,
      liveRole: false,
    });
    expect(targetsToCheck({ ...SAVED, liveRoleId: '8' }, SAVED)).toEqual({
      channel: false,
      mentionRole: false,
      liveRole: true,
    });
  });

  it('never checks a role that was cleared', () => {
    expect(targetsToCheck({ ...SAVED, mentionRoleId: null, liveRoleId: null }, SAVED)).toEqual({
      channel: false,
      mentionRole: false,
      liveRole: false,
    });
  });
});
