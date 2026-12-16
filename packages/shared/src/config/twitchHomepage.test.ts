import { describe, expect, it } from 'vitest';
import { TWITCH_SECTIONS, twitchChatConfigSchema } from './twitchChat';
import {
  HOMEPAGE_DEFAULTS,
  HOMEPAGE_SOCIALS,
  discordInviteProblem,
  homepageUrlProblem,
  isValidTimeZone,
  twitchHomepageSchema,
} from './twitchHomepage';

const youtube = HOMEPAGE_SOCIALS.find((s) => s.key === 'youtube')!.hosts;

describe('homepage defaults', () => {
  it('fills a complete page from the channel’s own panels with zero setup', () => {
    const page = twitchHomepageSchema.parse(undefined);
    expect(page.tagline).toBe(HOMEPAGE_DEFAULTS.tagline);
    expect(page.about).toContain('I’m Alex');
    expect(page.timezone).toBe('America/Toronto');
    expect(page.durationHours).toBe(4);
    expect(page.schedule.map((r) => `${r.day} ${r.time}${r.off ? ' off' : ''}`)).toEqual([
      'sun 20:00',
      'mon 20:00',
      'tue 20:00',
      'wed 20:00 off',
      'thu 18:00',
      'fri 18:00',
      'sat 18:00',
    ]);
    expect(page.discord.invite).toBe('https://discord.gg/G8zkPMutye');
    expect(page.discord.name).toBe('Ribbit Retreat');
    expect(page.rules[0]).toBe('This is an 18+ community');
    expect(page.rules).toHaveLength(9);
    expect(page.communityName).toBe('Tadpoles');
    expect(page.showClips).toBe(true);
    // Only the streamer knows these, so none are made up.
    expect(Object.values(page.socials).every((url) => url === '')).toBe(true);
  });

  it('is part of the Twitch settings, so settings saved before it existed still parse', () => {
    const old = twitchChatConfigSchema.parse({ channel: 'thesleepyfroggo', commands: [] });
    expect(old.homepage.discord.name).toBe('Ribbit Retreat');
    expect(old.homepage.schedule).toHaveLength(7);
    expect(TWITCH_SECTIONS).toContain('homepage');
  });

  it('keeps what was saved and fills in the rest', () => {
    const page = twitchHomepageSchema.parse({ tagline: 'Hi!', discord: { name: 'Pond' } });
    expect(page.tagline).toBe('Hi!');
    expect(page.discord.name).toBe('Pond');
    expect(page.discord.invite).toBe('https://discord.gg/G8zkPMutye');
    expect(page.rules).toHaveLength(9);
  });

  it('defaults are fresh copies (editing one page never edits another)', () => {
    const a = twitchHomepageSchema.parse(undefined);
    a.schedule[0]!.time = '09:00';
    a.rules.push('extra');
    const b = twitchHomepageSchema.parse(undefined);
    expect(b.schedule[0]!.time).toBe('20:00');
    expect(b.rules).toHaveLength(9);
  });

  it('allows blanking optional sections', () => {
    const page = twitchHomepageSchema.parse({
      about: '',
      facts: [],
      schedule: [],
      rules: [],
      credits: [],
      discord: { invite: '' },
    });
    expect(page.about).toBe('');
    expect(page.schedule).toEqual([]);
    expect(page.discord.invite).toBe('');
  });
});

describe('homepage links', () => {
  it('accepts https links on the platform’s own hosts', () => {
    expect(homepageUrlProblem('https://www.youtube.com/@froggo', youtube)).toBeNull();
    expect(homepageUrlProblem('https://youtu.be/abc', youtube)).toBeNull();
    expect(homepageUrlProblem('  ', youtube)).toBeNull();
  });

  it.each([
    ['http://www.youtube.com/@froggo', 'https://'],
    ['javascript:alert(1)', 'https://'],
    ['youtube.com/@froggo', 'full link'],
    ['https://evil.example/@froggo', 'youtube.com'],
    ['https://youtube.com.evil.example/x', 'youtube.com'],
    ['https://user:pass@www.youtube.com/x', 'password'],
    ['https://www.youtube.com/', 'missing'],
  ])('refuses %s', (url, message) => {
    expect(homepageUrlProblem(url, youtube)).toContain(message);
  });

  it('refuses a social link on the wrong host through the schema', () => {
    const parsed = twitchHomepageSchema.safeParse({ socials: { tiktok: 'https://x.com/froggo' } });
    expect(parsed.success).toBe(false);
    const ok = twitchHomepageSchema.safeParse({
      socials: { tiktok: 'https://www.tiktok.com/@froggo', twitter: 'https://x.com/froggo' },
    });
    expect(ok.success).toBe(true);
  });

  it('only takes Discord invite links', () => {
    expect(discordInviteProblem('https://discord.gg/G8zkPMutye')).toBeNull();
    expect(discordInviteProblem('https://discord.com/invite/G8zkPMutye')).toBeNull();
    expect(discordInviteProblem('')).toBeNull();
    expect(discordInviteProblem('https://discord.com/channels/1/2')).toContain('invite link');
    expect(discordInviteProblem('http://discord.gg/abc')).toContain('https://');
    expect(discordInviteProblem('https://dlscord.gg/abc')).toContain('discord.gg');
    expect(twitchHomepageSchema.safeParse({ discord: { invite: 'https://example.com/x' } }).success).toBe(
      false,
    );
  });
});

describe('homepage limits', () => {
  const fails = (input: unknown) => !twitchHomepageSchema.safeParse(input).success;

  it('caps lengths and list sizes', () => {
    expect(fails({ tagline: 'x'.repeat(161) })).toBe(true);
    expect(fails({ tagline: 'x'.repeat(160) })).toBe(false);
    expect(fails({ about: 'x'.repeat(1201) })).toBe(true);
    expect(fails({ rules: Array.from({ length: 13 }, (_, i) => `rule ${i}`) })).toBe(true);
    expect(fails({ rules: ['ok', ''] })).toBe(true);
    expect(fails({ facts: ['x'.repeat(49)] })).toBe(true);
    expect(
      fails({ schedule: Array.from({ length: 15 }, () => ({ day: 'mon', time: '20:00' })) }),
    ).toBe(true);
  });

  it('checks schedule times, days and the time zone', () => {
    expect(fails({ schedule: [{ day: 'mon', time: '25:00' }] })).toBe(true);
    expect(fails({ schedule: [{ day: 'mon', time: '8pm' }] })).toBe(true);
    expect(fails({ schedule: [{ day: 'funday', time: '20:00' }] })).toBe(true);
    expect(fails({ schedule: [{ day: 'mon', time: '07:30' }] })).toBe(false);
    expect(fails({ timezone: 'Mars/Olympus_Mons' })).toBe(true);
    expect(fails({ timezone: 'Europe/London' })).toBe(false);
    expect(fails({ durationHours: 25 })).toBe(true);
    expect(isValidTimeZone('America/Vancouver')).toBe(true);
    expect(isValidTimeZone('')).toBe(false);
  });
});
