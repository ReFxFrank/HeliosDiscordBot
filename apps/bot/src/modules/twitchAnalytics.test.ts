import { describe, expect, it } from 'vitest';
import {
  averageViewers,
  buildRecap,
  dayKey,
  moderationSource,
  sameBroadcast,
} from './twitchAnalytics';

describe('moderationSource', () => {
  it('labels filters by name and counts one action', () => {
    expect(
      moderationSource({ kind: 'filter', action: 'timeout', detail: '', data: { filter: 'caps' } }),
    ).toEqual({ source: 'filter:caps', count: 1 });
  });

  it('counts a nuke once per chatter hit', () => {
    expect(
      moderationSource({
        kind: 'nuke',
        action: 'delete',
        detail: '',
        data: { users: [{ id: '1' }, { id: '2' }, { id: '3' }] },
      }),
    ).toEqual({ source: 'nuke', count: 3 });
  });

  it('ignores non-moderation log entries', () => {
    expect(moderationSource({ kind: 'command', action: 'add', detail: '!hi' })).toBeNull();
    expect(moderationSource({ kind: 'quote', action: 'remove', detail: '#1' })).toBeNull();
    expect(moderationSource({ kind: 'rollback', action: 'rollback', detail: '' })).toBeNull();
  });

  it('counts blocked terms and warnings', () => {
    expect(moderationSource({ kind: 'blocked_term', action: 'ban', detail: '' })).toEqual({
      source: 'blocked_term',
      count: 1,
    });
    expect(
      moderationSource({
        kind: 'filter',
        action: 'warning',
        detail: '',
        data: { filter: 'links' },
      }),
    ).toEqual({ source: 'filter:links', count: 1 });
  });
});

describe('averageViewers', () => {
  it('rounds the mean of the samples', () => {
    expect(
      averageViewers([
        [0, 10],
        [1, 11],
        [2, 13],
      ]),
    ).toBe(11);
  });

  it('is zero with no samples', () => {
    expect(averageViewers([])).toBe(0);
  });
});

describe('dayKey', () => {
  it('uses the UTC calendar day', () => {
    expect(dayKey(Date.UTC(2026, 10, 15, 23, 59))).toBe('2026-11-15');
    expect(dayKey(Date.UTC(2026, 10, 16, 0, 0))).toBe('2026-11-16');
  });
});

describe('buildRecap', () => {
  const stream = {
    title: 'Ribbit ranked grind',
    startedAt: new Date(Date.UTC(2026, 10, 15, 18, 0)),
    endedAt: new Date(Date.UTC(2026, 10, 15, 21, 30)),
    categories: [{ name: 'Valorant' }, { name: 'Just Chatting' }, { name: 'Valorant' }],
    avgViewers: 42,
    peakViewers: 77,
    messages: 1234,
    chatters: 56,
    follows: 9,
    subs: 1,
    giftedSubs: 5,
    bits: 0,
    raids: 1,
    raidViewers: 30,
    modActions: 4,
    followersAtEnd: 1500,
  };

  it('summarises the stream and links to the dashboard', () => {
    const message = buildRecap(
      'thesleepyfroggo',
      stream,
      'https://hopps.refx.gg/servers/1/twitch/analytics',
    );
    const embed = message.embeds?.[0] as {
      toJSON: () => { fields: { name: string; value: string }[]; title: string };
    };
    const json = embed.toJSON();
    const field = (name: string) => json.fields.find((f) => f.name === name)?.value;
    expect(json.title).toBe('Ribbit ranked grind');
    expect(field('Average viewers')).toBe('42');
    expect(field('Peak viewers')).toBe('77');
    expect(field('Chat')).toContain('1,234');
    expect(field('Support')).toContain('**9** new followers');
    expect(field('Support')).toContain('**1** sub');
    expect(field('Support')).toContain('**5** gifted');
    expect(field('Support')).not.toContain('bits');
    expect(field('Played')).toBe('Valorant, Just Chatting');
    expect(field('Channel')).toContain('1,500 followers');
    expect(message.components).toHaveLength(1);
    expect(message.allowedMentions).toEqual({ parse: [] });
  });

  it('skips the button without a dashboard URL', () => {
    expect(buildRecap('x', stream, null).components).toHaveLength(0);
  });
});

describe('moderationSource skips actions that did not happen', () => {
  it('ignores punishments Twitch refused', () => {
    expect(
      moderationSource({
        kind: 'filter',
        action: 'timeout',
        detail: '',
        data: { filter: 'caps', done: false },
      }),
    ).toBeNull();
  });

  it('ignores nukes that hit nobody', () => {
    expect(
      moderationSource({ kind: 'nuke', action: 'timeout', detail: '', data: { users: [] } }),
    ).toBeNull();
    expect(moderationSource({ kind: 'nuke', action: 'timeout', detail: '' })).toBeNull();
  });
});

describe('sameBroadcast', () => {
  const start = Date.UTC(2026, 10, 15, 18, 0);

  it('trusts stream ids when both sides have one', () => {
    expect(
      sameBroadcast(
        { streamId: 'a', startedAt: start },
        { streamId: 'a', startedAt: start + 3_600_000 },
      ),
    ).toBe(true);
    // A quick restart is a new broadcast even though it started minutes later.
    expect(
      sameBroadcast(
        { streamId: 'a', startedAt: start },
        { streamId: 'b', startedAt: start + 60_000 },
      ),
    ).toBe(false);
  });

  it('falls back to start times within 15 minutes', () => {
    expect(
      sameBroadcast(
        { streamId: null, startedAt: start },
        { streamId: 'a', startedAt: start + 5 * 60_000 },
      ),
    ).toBe(true);
    expect(
      sameBroadcast(
        { streamId: null, startedAt: start },
        { streamId: 'a', startedAt: start + 20 * 60_000 },
      ),
    ).toBe(false);
  });
});

describe('moderationSource counts nuke actions Twitch accepted', () => {
  it('uses punished over the matched users', () => {
    expect(
      moderationSource({
        kind: 'nuke',
        action: 'timeout',
        detail: '',
        data: { users: [{ id: '1' }, { id: '2' }, { id: '3' }], punished: 2 },
      }),
    ).toEqual({ source: 'nuke', count: 2 });
  });

  it('skips a nuke where every action failed', () => {
    expect(
      moderationSource({
        kind: 'nuke',
        action: 'ban',
        detail: '',
        data: { users: [{ id: '1' }], punished: 0 },
      }),
    ).toBeNull();
  });
});
