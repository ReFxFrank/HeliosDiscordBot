import { PermissionFlagsBits, PermissionsBitField } from 'discord.js';
import { describe, expect, it } from 'vitest';
import { memberCanPostIn } from './channelAccess';

function channel(perms: bigint[] | null, thread = false) {
  return {
    permissionsFor: () => (perms ? new PermissionsBitField(perms) : null),
    isThread: () => thread,
  } as unknown as Parameters<typeof memberCanPostIn>[0];
}

const member = (timedOut = false) =>
  ({ isCommunicationDisabled: () => timedOut }) as unknown as Parameters<typeof memberCanPostIn>[1];

const { ViewChannel, SendMessages, SendMessagesInThreads } = PermissionFlagsBits;

describe('memberCanPostIn', () => {
  it('allows a member who can see and send in the channel', () => {
    expect(memberCanPostIn(channel([ViewChannel, SendMessages]), member())).toBe(true);
  });

  it('refuses a read-only channel like #announcements', () => {
    expect(memberCanPostIn(channel([ViewChannel]), member())).toBe(false);
  });

  it('needs Send Messages in Threads inside a thread', () => {
    expect(memberCanPostIn(channel([ViewChannel, SendMessages], true), member())).toBe(false);
    expect(memberCanPostIn(channel([ViewChannel, SendMessagesInThreads], true), member())).toBe(
      true,
    );
  });

  it('refuses a timed-out member even where their roles could post', () => {
    expect(memberCanPostIn(channel([ViewChannel, SendMessages]), member(true))).toBe(false);
  });

  it('refuses when the channel or member is unknown', () => {
    expect(memberCanPostIn(null, member())).toBe(false);
    expect(memberCanPostIn(channel([ViewChannel, SendMessages]), null)).toBe(false);
    expect(memberCanPostIn(channel(null), member())).toBe(false);
  });
});
