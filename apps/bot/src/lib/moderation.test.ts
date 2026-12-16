import { describe, expect, it } from 'vitest';
import type { GuildMember } from 'discord.js';
import type { EscalationRung } from '@refx/shared';
import { isImmuneMember, matchEscalation, moderationTargetError, outranks } from './moderation';

interface FakeRole {
  position: number;
  comparePositionTo(other: FakeRole): number;
}

const role = (position: number): FakeRole => ({
  position,
  comparePositionTo(other) {
    return position - other.position;
  },
});

/** A member with these role ids, whose highest role sits at `position`. */
const fakeMember = (
  roleIds: string[],
  position = 1,
  can: Partial<Pick<GuildMember, 'bannable' | 'kickable' | 'moderatable'>> = {},
): GuildMember =>
  ({
    roles: { cache: new Set(roleIds), highest: role(position) },
    bannable: true,
    kickable: true,
    moderatable: true,
    ...can,
  }) as unknown as GuildMember;

const ladder: EscalationRung[] = [
  { threshold: 3, action: 'timeout', durationMinutes: 60 },
  { threshold: 5, action: 'kick', durationMinutes: 60 },
];

describe('matchEscalation', () => {
  it('fires only at an exact warn count (once per threshold)', () => {
    expect(matchEscalation(ladder, 3)?.action).toBe('timeout');
    expect(matchEscalation(ladder, 5)?.action).toBe('kick');
  });

  it('does not fire between rungs, below the first, or above the last', () => {
    expect(matchEscalation(ladder, 1)).toBeNull();
    expect(matchEscalation(ladder, 4)).toBeNull();
    expect(matchEscalation(ladder, 10)).toBeNull();
  });
});

describe('isImmuneMember', () => {
  it('is true only when the member holds an immune role', () => {
    expect(isImmuneMember(fakeMember(['imm']), ['imm'])).toBe(true);
    expect(isImmuneMember(fakeMember(['other']), ['imm'])).toBe(false);
    expect(isImmuneMember(fakeMember([]), [])).toBe(false);
  });
});

describe('outranks', () => {
  it('needs a strictly higher top role', () => {
    expect(outranks(fakeMember([], 5), fakeMember([], 3))).toBe(true);
    expect(outranks(fakeMember([], 3), fakeMember([], 3))).toBe(false);
    expect(outranks(fakeMember([], 2), fakeMember([], 3))).toBe(false);
  });
});

describe('moderationTargetError', () => {
  const base = {
    actorId: 'mod',
    actorMember: fakeMember(['modrole'], 10),
    botId: 'bot',
    guildOwnerId: 'owner',
    immuneRoleIds: ['imm'],
    actionVerb: 'warn',
  };

  it('blocks self, the bot, the owner, and immune members', () => {
    expect(moderationTargetError({ ...base, targetId: 'mod', targetMember: null })).toMatch(
      /yourself/,
    );
    expect(moderationTargetError({ ...base, targetId: 'bot', targetMember: null })).toMatch(
      /myself/,
    );
    expect(moderationTargetError({ ...base, targetId: 'owner', targetMember: null })).toMatch(
      /owner/,
    );
    expect(
      moderationTargetError({ ...base, targetId: 't', targetMember: fakeMember(['imm']) }),
    ).toMatch(/immune/);
  });

  it('allows a normal target below the moderator', () => {
    expect(
      moderationTargetError({ ...base, targetId: 't', targetMember: fakeMember(['other'], 3) }),
    ).toBeNull();
  });

  it('refuses a target whose top role is the same as or above the moderator’s', () => {
    for (const position of [10, 15]) {
      expect(
        moderationTargetError({
          ...base,
          targetId: 'senior',
          targetMember: fakeMember(['admin'], position),
        }),
      ).toMatch(/same as or above yours/);
    }
  });

  it('lets the server owner act on anyone below the bot', () => {
    expect(
      moderationTargetError({
        ...base,
        actorId: 'owner',
        actorMember: fakeMember([], 1),
        targetId: 'senior',
        targetMember: fakeMember(['admin'], 15),
      }),
    ).toBeNull();
  });

  it('allows a user who isn’t in the server (nothing to compare)', () => {
    expect(moderationTargetError({ ...base, targetId: 'gone', targetMember: null })).toBeNull();
  });

  it('says so up front when the bot’s own role can’t reach the target', () => {
    const target = fakeMember([], 3, { bannable: false, kickable: false, moderatable: false });
    expect(
      moderationTargetError({ ...base, targetId: 't', targetMember: target, botAction: 'ban' }),
    ).toMatch(/My role needs to be above theirs/);
    expect(
      moderationTargetError({ ...base, targetId: 't', targetMember: target, botAction: 'kick' }),
    ).toMatch(/My role needs to be above theirs/);
    expect(
      moderationTargetError({ ...base, targetId: 't', targetMember: target, botAction: 'timeout' }),
    ).toMatch(/admins can’t be timed out/);
    // A warn doesn't need the bot to outrank anyone.
    expect(moderationTargetError({ ...base, targetId: 't', targetMember: target })).toBeNull();
  });
});
