import { describe, expect, it } from 'vitest';
import { twitchChatConfigSchema } from '@refx/shared';
import {
  frogBoxIssues,
  frogBoxProblem,
  frogOddsEach,
  frogOddsState,
  frogSaveProblem,
  prepareFrogBox,
} from './frogs-form';

const config = twitchChatConfigSchema.parse({});
const box = config.frogBox;

describe('the odds’ running total', () => {
  it('says plainly what is missing or too much', () => {
    expect(frogOddsState(box.odds)).toEqual({ ok: true, text: 'Total: 100%.' });
    expect(frogOddsState({ ...box.odds, common: 57.5 })).toEqual({
      ok: false,
      text: 'Total: 97.5%. That’s 2.5% missing: it has to be exactly 100%.',
    });
    expect(frogOddsState({ ...box.odds, legendary: 3.1 }).text).toBe(
      'Total: 100.1%. That’s 0.1% too much: it has to be exactly 100%.',
    );
    expect(frogOddsState({ ...box.odds, epic: Number.NaN }).ok).toBe(false);
  });

  it('counts in whole tenths, so thirds work', () => {
    const thirds = { common: 33.3, rare: 33.3, epic: 33.3, legendary: 0.1 };
    expect(frogOddsState(thirds).ok).toBe(true);
    expect(frogSaveProblem(config, { ...box, odds: thirds })).toBeNull();
  });

  it('says how likely one frog of a rarity is', () => {
    expect(frogOddsEach('legendary', 3)).toBe('2 frogs, 1.5% each');
    expect(frogOddsEach('epic', Number.NaN)).toBe('5 frogs');
  });
});

describe('checking before a save', () => {
  it('tidies names', () => {
    const next = prepareFrogBox({
      ...box,
      open: { command: ' !FrogBox', aliases: ['!Box', 'box', 'frogbox', ''] },
    });
    expect(next.open).toEqual({ command: 'frogbox', aliases: ['box'] });
  });

  it('names the empty box and the tab it’s on', () => {
    expect(frogBoxProblem({ ...box, cost: Number.NaN })).toMatchObject({ tab: 'settings' });
    expect(frogBoxProblem({ ...box, size: 40 })).toEqual({
      tab: 'stream',
      text: 'Size: use a whole number from 50 to 100.',
    });
    expect(frogBoxProblem({ ...box, show: { command: '', aliases: [] } })?.text).toMatch(/name/);
    expect(frogBoxProblem(box)).toBeNull();
  });

  it('refuses more than one decimal', () => {
    const odds = { ...box.odds, common: 59.96, rare: 27.04 };
    expect(frogSaveProblem(config, { ...box, odds })?.text).toMatch(/one decimal/);
  });

  it('shows a taken name when it’s switched on, and not while it’s off', () => {
    const taken = twitchChatConfigSchema.parse({
      commands: [{ id: 'c1', name: 'ribbits', aliases: ['frogs'], response: 'ribbit' }],
    });
    expect(frogBoxIssues(taken, box)).toEqual({});
    expect(frogSaveProblem(taken, box)).toBeNull();
    const on = { ...box, enabled: true };
    expect(frogBoxIssues(taken, on)).toEqual({
      collection: ['!frogs is a custom command. Switch that command off or pick another name.'],
    });
    expect(frogSaveProblem(taken, on)).toEqual({
      tab: 'settings',
      text: '!frogs is a custom command. Switch that command off or pick another name.',
    });
  });
});
