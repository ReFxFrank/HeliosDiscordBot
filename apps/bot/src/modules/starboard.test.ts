import { ChannelType, PermissionFlagsBits, PermissionsBitField, type Role } from 'discord.js';
import { describe, expect, it } from 'vitest';
import { boardMayShowSource, type StarChannel } from './starboard';

const everyone = { id: 'everyone' } as Role;
const members = { id: 'members' } as Role;
const staff = { id: 'staff' } as Role;
const roles = [everyone, members, staff];

/** A channel that the listed role ids can view. */
function chan(viewers: string[], extra: Partial<StarChannel> = {}): StarChannel {
  return {
    type: ChannelType.GuildText,
    nsfw: false,
    permissionsFor: (role: Role) =>
      new PermissionsBitField(viewers.includes(role.id) ? [PermissionFlagsBits.ViewChannel] : []),
    ...extra,
  };
}

const publicBoard = chan(['everyone', 'members', 'staff']);

describe('boardMayShowSource', () => {
  it('boards messages from a public channel', () => {
    expect(boardMayShowSource(chan(['everyone', 'members', 'staff']), publicBoard, roles)).toBe(
      true,
    );
  });

  it('never copies a staff-only channel onto a public board', () => {
    expect(boardMayShowSource(chan(['staff']), publicBoard, roles)).toBe(false);
  });

  it('keeps verification-gated servers working (everything hidden from @everyone)', () => {
    const board = chan(['members', 'staff']);
    expect(boardMayShowSource(chan(['members', 'staff']), board, roles)).toBe(true);
    expect(boardMayShowSource(chan(['staff']), board, roles)).toBe(false);
  });

  it('lets a staff-only board show staff channels', () => {
    expect(boardMayShowSource(chan(['staff']), chan(['staff']), roles)).toBe(true);
  });

  it('keeps NSFW messages off an SFW board', () => {
    const nsfw = chan(['everyone', 'members', 'staff'], { nsfw: true });
    expect(boardMayShowSource(nsfw, publicBoard, roles)).toBe(false);
    expect(
      boardMayShowSource(nsfw, chan(['everyone', 'members', 'staff'], { nsfw: true }), roles),
    ).toBe(true);
  });

  it('treats a thread in an NSFW channel as NSFW', () => {
    const thread = chan(['everyone', 'members', 'staff'], {
      type: ChannelType.PublicThread,
      nsfw: undefined,
      parent: { nsfw: true },
    });
    expect(boardMayShowSource(thread, publicBoard, roles)).toBe(false);
  });

  it('never boards private threads', () => {
    const thread = chan(['everyone', 'members', 'staff'], { type: ChannelType.PrivateThread });
    expect(boardMayShowSource(thread, publicBoard, roles)).toBe(false);
  });
});
