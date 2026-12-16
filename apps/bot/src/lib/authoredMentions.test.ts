import { describe, expect, it, vi } from 'vitest';
import { PermissionFlagsBits, type Guild, type GuildTextBasedChannel } from 'discord.js';

vi.mock('@refx/database', () => ({ prisma: {} }));

import {
  allowedMentionsForAuthor,
  neutralizeMentions,
  writesPrivilegedMention,
} from './authoredMentions';

const LOCKED = '200000000000000001';
const OPEN = '200000000000000002';
const ADMIN = '300000000000000001';
const MANAGER = '300000000000000002';

const guild = {
  members: {
    cache: new Map([
      [ADMIN, { id: ADMIN }],
      [MANAGER, { id: MANAGER }],
    ]),
    fetch: vi.fn(async () => {
      throw new Error('unknown member');
    }),
  },
  roles: {
    cache: new Map([
      [LOCKED, { mentionable: false }],
      [OPEN, { mentionable: true }],
    ]),
  },
} as unknown as Guild;

const channel = {
  permissionsFor: (member: { id: string }) => ({
    has: (flag: bigint) => flag === PermissionFlagsBits.MentionEveryone && member.id === ADMIN,
  }),
} as unknown as GuildTextBasedChannel;

describe('writesPrivilegedMention', () => {
  it('spots @everyone, @here and role mentions, not user mentions', () => {
    expect(writesPrivilegedMention('hi @everyone')).toBe(true);
    expect(writesPrivilegedMention('hi @here')).toBe(true);
    expect(writesPrivilegedMention(`hi <@&${OPEN}>`)).toBe(true);
    expect(writesPrivilegedMention('GG <@123456789012345678>, level 5!')).toBe(false);
  });
});

describe('allowedMentionsForAuthor', () => {
  it('keeps an admin’s @everyone and role pings working', async () => {
    const text = `@everyone <@&${LOCKED}> <@&${OPEN}> event soon`;
    expect(await allowedMentionsForAuthor(guild, channel, text, ADMIN)).toEqual({
      parse: ['users', 'everyone'],
      roles: [LOCKED, OPEN],
    });
  });

  it('stops a manager without Mention @everyone pinging everyone or locked roles', async () => {
    const text = `@everyone <@&${LOCKED}> <@&${OPEN}> hi`;
    expect(await allowedMentionsForAuthor(guild, channel, text, MANAGER)).toEqual({
      parse: ['users'],
      roles: [OPEN],
    });
  });

  it('treats an unknown or departed author as unable to mention everyone', async () => {
    expect(await allowedMentionsForAuthor(guild, channel, '@here', null)).toEqual({
      parse: ['users'],
      roles: [],
    });
    expect(await allowedMentionsForAuthor(guild, channel, '@here', '300000000000000009')).toEqual({
      parse: ['users'],
      roles: [],
    });
  });

  it('lets an admin’s role ping through without also allowing @everyone', async () => {
    // A level-up template that pings a role: a server renamed "@everyone" and
    // filled in through {server} must not ping everyone.
    const template = `<@&${LOCKED}> GG {user}, welcome to {server}`;
    expect(await allowedMentionsForAuthor(guild, channel, template, ADMIN)).toEqual({
      parse: ['users'],
      roles: [LOCKED],
    });
  });

  it('judges the template, so a filled-in placeholder adds no ping', async () => {
    const template = 'GG {user}, you levelled up in {server}!';
    const rendered = template.replace('{server}', `@everyone <@&${LOCKED}>`);
    const allowed = await allowedMentionsForAuthor(guild, channel, template, ADMIN);
    expect(allowed).toEqual({ parse: ['users'] });
    // Nothing in the whitelist covers what the placeholder injected.
    expect(rendered).toContain('@everyone');
    expect(allowed.roles ?? []).not.toContain(LOCKED);
  });

  it('skips the author lookup for text with no role or everyone ping', async () => {
    const lookup = vi.fn(async () => ADMIN);
    expect(await allowedMentionsForAuthor(guild, channel, 'GG <@1>!', lookup)).toEqual({
      parse: ['users'],
    });
    expect(lookup).not.toHaveBeenCalled();
    await allowedMentionsForAuthor(guild, channel, '@everyone GG', lookup);
    expect(lookup).toHaveBeenCalledTimes(1);
  });
});

describe('neutralizeMentions', () => {
  it('defuses everyone, here, user and role mentions in a filled-in value', () => {
    const value = neutralizeMentions(
      '@everyone @here <@123456789012345678> <@&200000000000000001>',
    );
    expect(writesPrivilegedMention(value)).toBe(false);
    expect(value).not.toMatch(/<@&?\d/);
    expect(value.replaceAll('\u200b', '')).toBe(
      '@everyone @here <@123456789012345678> <@&200000000000000001>',
    );
  });

  it('leaves names without an @ alone', () => {
    expect(neutralizeMentions('ReFx RP')).toBe('ReFx RP');
  });
});
