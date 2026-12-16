import { describe, expect, it } from 'vitest';
import { scheduledAllowedMentions } from './scheduledMessages';

const LOCKED = '200000000000000001';
const OPEN = '200000000000000002';
const isRoleMentionable = (roleId: string) => roleId === OPEN;

describe('scheduledAllowedMentions', () => {
  it('lets an author who can mention everyone ping as written', () => {
    const content = `@everyone <@&${LOCKED}> <@&${OPEN}> event soon`;
    expect(
      scheduledAllowedMentions(content, { authorCanMentionEveryone: true, isRoleMentionable }),
    ).toEqual({ parse: ['users', 'everyone'], roles: [LOCKED, OPEN] });
  });

  it('stops a manager without Mention @everyone pinging everyone or locked roles', () => {
    const content = `@everyone @here <@&${LOCKED}> <@&${OPEN}> hi`;
    expect(
      scheduledAllowedMentions(content, { authorCanMentionEveryone: false, isRoleMentionable }),
    ).toEqual({ parse: ['users'], roles: [OPEN] });
  });

  it('only allows pings that are actually written in the message', () => {
    // No @everyone/@here written, so none allowed, even for an admin author.
    expect(
      scheduledAllowedMentions('plain text', { authorCanMentionEveryone: true, isRoleMentionable }),
    ).toEqual({ parse: ['users'], roles: [] });
  });

  it('lists a role once even when it is mentioned twice', () => {
    expect(
      scheduledAllowedMentions(`<@&${OPEN}> and again <@&${OPEN}>`, {
        authorCanMentionEveryone: false,
        isRoleMentionable,
      }).roles,
    ).toEqual([OPEN]);
  });
});
