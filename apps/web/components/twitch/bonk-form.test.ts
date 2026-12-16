import {
  MEDIA_AUDIO_MAX_BYTES,
  TWITCH_BONK_DEFAULT_ITEMS,
  TWITCH_BONK_MAX_ITEMS,
  TWITCH_BONK_MAX_SOUNDS,
  twitchChatConfigSchema,
  type TwitchBonkItem,
  type TwitchBonkSoundFile,
} from '@refx/shared';
import { describe, expect, it } from 'vitest';
import {
  addBonkItem,
  bonkAgo,
  bonkAimFromClick,
  bonkBuiltinsChanged,
  bonkCalibrating,
  bonkCalibrationPosition,
  patchBonkItem,
  removeBonkItem,
  bonkImageProblem,
  bonkProblem,
  bonkStatusRefreshMs,
  bonkVtsInfo,
  isBuiltinBonkItem,
  prepareBonk,
  restoreBuiltinBonkItems,
  addBonkSound,
  bonkSoundDeleteNote,
  bonkSoundFileProblem,
  bonkSoundGroups,
  bonkSoundLabel,
  bonkSoundName,
  bonkSoundSilent,
  bonkSoundUses,
  bonkSoundUsesText,
  patchBonkSound,
  removeBonkSound,
  setAllItemsToDefaultSound,
} from './bonk-form';

const bonk = (raw: Record<string, unknown> = {}) =>
  twitchChatConfigSchema.parse({ points: { enabled: true }, bonk: raw }).bonk;

const upload = '/media/abcdefghijklmnopqrst.png';
const custom = (over: Partial<TwitchBonkItem> = {}): TwitchBonkItem => ({
  id: 'item-abc123',
  name: 'Cat',
  image: upload,
  enabled: true,
  weight: 1,
  scale: 1,
  sound: 'bonk',
  ...over,
});

describe('bonkProblem', () => {
  it('accepts the defaults', () => {
    expect(bonkProblem(bonk())).toBeNull();
    expect(bonkProblem(bonk({ enabled: true }))).toBeNull();
  });

  it('names a number that is empty, fractional or out of range', () => {
    const b = bonk();
    expect(bonkProblem({ ...b, throwMs: Number.NaN })).toBe('Throw time: enter a whole number.');
    expect(bonkProblem({ ...b, itemSize: 12.5 })).toBe('Item size: enter a whole number.');
    expect(bonkProblem({ ...b, command: { ...b.command, cost: -1 } })).toMatch(
      /^!bonk cost: use 0/,
    );
    expect(bonkProblem({ ...b, barrageCommand: { ...b.barrageCommand, count: 1 } })).toMatch(
      /^!barrage items: use 2 to 100/,
    );
    // Aim and item sizes may be decimals.
    expect(bonkProblem({ ...b, aim: { x: 33.3, y: 40 } })).toBeNull();
    expect(bonkProblem({ ...b, items: [custom({ scale: 1.25 })] })).toBeNull();
    expect(bonkProblem({ ...b, items: [custom({ scale: 5 })] })).toMatch(
      /^Cat size: use 0\.25 to 4/,
    );
  });

  it('wants every custom item named and uploaded here', () => {
    const b = bonk();
    expect(bonkProblem({ ...b, items: [custom({ name: '  ' })] })).toBe('Give every item a name.');
    expect(bonkProblem({ ...b, items: [custom({ image: '' })] })).toBe(
      'Cat: Upload an image for this item.',
    );
    expect(
      bonkProblem({ ...b, items: [custom({ image: 'https://example.com/cat.png' })] }),
    ).toMatch(/^Cat: Use the Upload button/);
    expect(
      bonkProblem({ ...b, items: [custom({ image: `https://dash.example.com${upload}` })] }),
    ).toBeNull();
  });

  it('needs something to throw while Bonk is on', () => {
    const b = bonk({ enabled: true });
    const off = b.items.map((item) => ({ ...item, enabled: false }));
    expect(bonkProblem({ ...b, items: off })).toMatch(/^Turn on at least one item/);
    expect(bonkProblem({ ...b, items: off, emotes: { enabled: true, weight: 3 } })).toBeNull();
    expect(bonkProblem({ ...b, enabled: false, items: off })).toBeNull();
  });

  it('checks reward names', () => {
    const b = bonk();
    const reward = {
      id: 'reward-a',
      enabled: true,
      title: 'Bonk',
      kind: 'single',
      count: 10,
    } as const;
    expect(bonkProblem({ ...b, rewards: [{ ...reward, title: ' ' }] })).toBe(
      'Enter the name of every channel point reward.',
    );
    expect(
      bonkProblem({ ...b, rewards: [reward, { ...reward, id: 'reward-b', title: 'bonk' }] }),
    ).toBe('The “bonk” reward is listed twice.');
    expect(bonkProblem({ ...b, rewards: [{ ...reward, count: 0 }] })).toMatch(
      /^“Bonk” reward items: use 1/,
    );
  });
});

describe('prepareBonk', () => {
  it('trims names, images and reward titles', () => {
    const b = bonk();
    const ready = prepareBonk({
      ...b,
      items: [custom({ name: ' Cat ', image: ` ${upload} ` })],
      rewards: [{ id: 'reward-a', enabled: true, title: ' Bonk ', kind: 'single', count: 10 }],
    });
    expect(ready.items[0]).toMatchObject({ name: 'Cat', image: upload });
    expect(ready.rewards[0]?.title).toBe('Bonk');
  });

  it('resets a hidden barrage count left invalid on a "One item" trigger', () => {
    const b = bonk();
    const reward = {
      id: 'reward-a',
      enabled: true,
      title: 'Bonk',
      kind: 'single',
      count: 10,
    } as const;
    // Emptied (NaN) or out of range, then switched back to "One item".
    const broken = {
      ...b,
      subs: { ...b.subs, kind: 'single' as const, count: Number.NaN },
      follows: { ...b.follows, kind: 'single' as const, count: 0 },
      rewards: [{ ...reward, count: Number.NaN }],
    };
    expect(bonkProblem(broken)).toMatch(/^Sub barrage items/);
    const ready = prepareBonk(broken);
    expect(ready.subs.count).toBe(10);
    expect(ready.follows.count).toBe(10);
    expect(ready.rewards[0]?.count).toBe(10);
    expect(bonkProblem(ready)).toBeNull();
    expect(
      twitchChatConfigSchema.safeParse({ points: { enabled: true }, bonk: ready }).success,
    ).toBe(true);
  });

  it('keeps a valid hidden count, and a barrage count for the field to flag', () => {
    const b = bonk();
    const kept = prepareBonk({ ...b, subs: { ...b.subs, kind: 'single', count: 25 } });
    expect(kept.subs.count).toBe(25);
    // Shown on screen, so it's left for bonkProblem to name.
    const barrage = { ...b, subs: { ...b.subs, kind: 'barrage' as const, count: Number.NaN } };
    expect(prepareBonk(barrage).subs.count).toBeNaN();
    expect(bonkProblem(prepareBonk(barrage))).toBe('Sub barrage items: enter a whole number.');
  });
});

describe('item list updaters', () => {
  it('applies a late change to the latest list, not the one it was made from', () => {
    const a = custom({ id: 'item-a', image: '' });
    const c = custom({ id: 'item-c', image: '' });
    let items: TwitchBonkItem[] = [a, c];
    const apply = (update: (prev: TwitchBonkItem[]) => TwitchBonkItem[]) => {
      items = update(items);
    };
    // Both uploads started from the same render; they finish one after the other.
    const firstUpload = patchBonkItem('item-a', { image: upload });
    const secondUpload = patchBonkItem('item-c', { image: '/media/zyxwvutsrqponmlkjihg.png' });
    apply(patchBonkItem('item-c', { name: 'Renamed meanwhile' }));
    apply(firstUpload);
    apply(secondUpload);
    expect(items.map((i) => [i.id, i.name, i.image])).toEqual([
      ['item-a', 'Cat', upload],
      ['item-c', 'Renamed meanwhile', '/media/zyxwvutsrqponmlkjihg.png'],
    ]);
    // A change to an item deleted meanwhile does nothing.
    apply(removeBonkItem('item-a'));
    apply(patchBonkItem('item-a', { image: upload }));
    expect(items.map((i) => i.id)).toEqual(['item-c']);
  });

  it('adds an item once, and not past the limit', () => {
    const added = addBonkItem(custom({ id: 'item-new' }));
    const once = added([custom()]);
    expect(once.map((i) => i.id)).toEqual(['item-abc123', 'item-new']);
    // Running the same updater again (React StrictMode) doesn't add it twice.
    expect(added(once)).toBe(once);
    const full = Array.from({ length: TWITCH_BONK_MAX_ITEMS }, (_, n) =>
      custom({ id: `item-${n}` }),
    );
    expect(added(full)).toBe(full);
  });
});

describe('hit sounds', () => {
  const mp3 = '/media/abcdefghijklmnopqrst.mp3';
  const wav = '/media/zyxwvutsrqponmlkjihg.wav';
  const sound = (over: Partial<TwitchBonkSoundFile> = {}): TwitchBonkSoundFile => ({
    id: 'sound-a',
    name: 'Airhorn',
    url: mp3,
    volume: 100,
    ...over,
  });
  const valid = (b: ReturnType<typeof bonk>) =>
    twitchChatConfigSchema.safeParse({ points: { enabled: true }, bonk: b }).success;

  it('names an upload after its file', () => {
    expect(bonkSoundName('airhorn.mp3')).toBe('airhorn');
    expect(bonkSoundName('my_big_bonk.final.wav')).toBe('my big bonk.final');
    expect(bonkSoundName('.mp3')).toBe('Sound');
    expect(bonkSoundName(`${'x'.repeat(60)}.ogg`)).toHaveLength(40);
  });

  it('checks the file size before uploading', () => {
    expect(bonkSoundFileProblem({ size: 20_000 })).toBeNull();
    expect(bonkSoundFileProblem({ size: MEDIA_AUDIO_MAX_BYTES })).toBeNull();
    expect(bonkSoundFileProblem({ size: MEDIA_AUDIO_MAX_BYTES + 1 })).toMatch(
      /The limit is 1\.0 MB/,
    );
    expect(bonkSoundFileProblem({ size: 0 })).toBe('That file is empty.');
  });

  it('adds a sound once, and not past the limit', () => {
    const b = bonk();
    const added = addBonkSound(sound());
    const once = added(b);
    expect(once.sounds.map((s) => s.id)).toEqual(['sound-a']);
    expect(added(once)).toBe(once);
    const full = {
      ...b,
      sounds: Array.from({ length: TWITCH_BONK_MAX_SOUNDS }, (_, n) => sound({ id: `sound-${n}` })),
    };
    expect(added(full)).toBe(full);
  });

  it('applies a late upload to the latest section', () => {
    let b = bonk();
    const upload = addBonkSound(sound());
    b = { ...b, volume: 25 };
    b = upload(b);
    expect(b.volume).toBe(25);
    b = patchBonkSound('sound-a', { name: 'Horn', volume: 40 })(b);
    expect(b.sounds[0]).toMatchObject({ name: 'Horn', volume: 40, url: mp3 });
  });

  it('deleting a sound resets what used it, in one change', () => {
    const b = bonk();
    const [first, second, ...rest] = b.items;
    const using = {
      ...b,
      sounds: [sound(), sound({ id: 'sound-b', name: 'Bell', url: wav })],
      items: [
        { ...first!, sound: 'custom:sound-a' as const },
        { ...second!, sound: 'custom:sound-b' as const },
        ...rest,
      ],
      defaultSound: 'custom:sound-a' as const,
    };
    expect(valid(using)).toBe(true);
    expect(bonkSoundUses(using, 'sound-a')).toEqual({ items: 1, isDefault: true });
    const after = removeBonkSound('sound-a')(using);
    expect(after.sounds.map((s) => s.id)).toEqual(['sound-b']);
    expect(after.items[0]?.sound).toBe('default');
    expect(after.items[1]?.sound).toBe('custom:sound-b');
    expect(after.defaultSound).toBe('bonk');
    expect(bonkProblem(after)).toBeNull();
    expect(valid(after)).toBe(true);
  });

  it('describes where a sound is used', () => {
    expect(bonkSoundUsesText({ items: 0, isDefault: false })).toBe('Not used yet');
    expect(bonkSoundUsesText({ items: 1, isDefault: false })).toBe('Used by 1 item');
    expect(bonkSoundUsesText({ items: 3, isDefault: true })).toBe('Default hit sound · 3 items');
    expect(bonkSoundUsesText({ items: 0, isDefault: true })).toBe('Default hit sound');
    expect(bonkSoundDeleteNote({ items: 2, isDefault: true })).toBe(
      '2 items will use the default hit sound and the default hit sound goes back to Bonk.',
    );
    expect(bonkSoundDeleteNote({ items: 0, isDefault: true })).toBe(
      'The default hit sound goes back to Bonk.',
    );
  });

  it('can set every item to the default sound', () => {
    const b = setAllItemsToDefaultSound(bonk());
    expect(b.items.every((item) => item.sound === 'default')).toBe(true);
    expect(valid(b)).toBe(true);
  });

  it('groups the choices for item and default selects', () => {
    const sounds = [sound(), sound({ id: 'sound-b', name: 'Bell' })];
    const item = bonkSoundGroups(sounds, { forItem: true });
    expect(item.map((g) => g.label)).toEqual(['Default', 'Built-in', 'Your sounds']);
    expect(item[0]?.options).toEqual([{ value: 'default', label: 'Default hit sound' }]);
    expect(item[1]?.options.map((o) => o.value)).toContain('none');
    expect(item[2]?.options.map((o) => o.value)).toEqual([
      'random',
      'custom:sound-a',
      'custom:sound-b',
    ]);
    const forDefault = bonkSoundGroups(sounds, { forItem: false });
    expect(forDefault.flatMap((g) => g.options).some((o) => o.value === 'default')).toBe(false);
    // A deleted sound stays visible so the select shows what's saved.
    const stale = bonkSoundGroups([], { forItem: true, current: 'custom:gone' });
    expect(stale[2]?.options.at(-1)).toEqual({ value: 'custom:gone', label: 'Deleted sound' });
    expect(stale[2]?.options[0]?.label).toMatch(/none yet/);
  });

  it('labels and silences choices', () => {
    const sounds = [sound()];
    expect(bonkSoundLabel('custom:sound-a', sounds)).toBe('Airhorn');
    expect(bonkSoundLabel('custom:gone', sounds)).toBe('Deleted sound');
    expect(bonkSoundLabel('squeak', sounds)).toBe('Squeak');
    expect(bonkSoundLabel('default', sounds)).toBe('Default hit sound');
    expect(bonkSoundSilent('none', 'bonk')).toBe(true);
    expect(bonkSoundSilent('default', 'none')).toBe(true);
    expect(bonkSoundSilent('default', 'random')).toBe(false);
    expect(bonkSoundSilent('random', 'none')).toBe(false);
  });

  it('flags sound problems the schema would reject', () => {
    const b = { ...bonk(), sounds: [sound()] };
    expect(bonkProblem(b)).toBeNull();
    expect(bonkProblem({ ...b, sounds: [sound({ name: ' ' })] })).toBe('Give every sound a name.');
    expect(bonkProblem({ ...b, sounds: [sound({ volume: 101 })] })).toMatch(
      /^Airhorn volume: use 0 to 100/,
    );
    expect(bonkProblem({ ...b, sounds: [sound({ volume: Number.NaN })] })).toBe(
      'Airhorn volume: enter a whole number.',
    );
    expect(bonkProblem({ ...b, sounds: [sound({ url: 'https://example.com/a.mp3' })] })).toMatch(
      /^Airhorn: upload the sound again/,
    );
    expect(bonkProblem({ ...b, sounds: [sound({ url: upload })] })).toMatch(/upload the sound/);
    expect(bonkProblem({ ...b, sounds: [sound(), sound({ name: 'Copy' })] })).toMatch(
      /listed twice/,
    );
    const [first, ...rest] = b.items;
    const deleted = { ...b, items: [{ ...first!, sound: 'custom:gone' as const }, ...rest] };
    expect(bonkProblem(deleted)).toBe(`${first!.name}: its sound was deleted. Pick another.`);
    expect(valid(deleted)).toBe(false);
    expect(bonkProblem({ ...b, defaultSound: 'custom:gone' })).toBe(
      'The default hit sound was deleted. Pick another.',
    );
    // Not allowed by the type either, but a hand-edited or old config could hold it.
    const selfDefault = { ...b, defaultSound: 'default' as never };
    expect(bonkProblem(selfDefault)).toBe('Pick a default hit sound.');
    expect(valid(selfDefault)).toBe(false);
    expect(bonkProblem({ ...b, defaultSound: 'random' })).toBeNull();
    expect(valid({ ...b, defaultSound: 'random' })).toBe(true);
    const tooMany = Array.from({ length: TWITCH_BONK_MAX_SOUNDS + 1 }, (_, n) =>
      sound({ id: `sound-${n}` }),
    );
    expect(bonkProblem({ ...b, sounds: tooMany })).toBe(`Up to ${TWITCH_BONK_MAX_SOUNDS} sounds.`);
  });

  it('trims sound names and addresses before saving', () => {
    const ready = prepareBonk({ ...bonk(), sounds: [sound({ name: ' Horn ', url: ` ${mp3} ` })] });
    expect(ready.sounds[0]).toMatchObject({ name: 'Horn', url: mp3 });
  });
});

describe('bonkAimFromClick', () => {
  const box = { left: 100, top: 50, width: 200, height: 100 };
  it('turns a pointer click into % of the screen, clamped', () => {
    expect(bonkAimFromClick({ clientX: 150, clientY: 75, detail: 1 }, box)).toEqual({
      x: 25,
      y: 25,
    });
    expect(bonkAimFromClick({ clientX: 500, clientY: 0, detail: 1 }, box)).toEqual({
      x: 100,
      y: 0,
    });
  });

  it('ignores keyboard activations, which have no position', () => {
    expect(bonkAimFromClick({ clientX: 0, clientY: 0, detail: 0 }, box)).toBeNull();
    expect(
      bonkAimFromClick({ clientX: 1, clientY: 1, detail: 1 }, { ...box, width: 0 }),
    ).toBeNull();
  });
});

describe('bonkCalibrationPosition', () => {
  const status = (
    calibration: { step: 'step1' | 'step2'; message: string | null; rev?: number },
    instance?: string,
  ) => ({
    calibration,
    ...(instance ? { instance } : {}),
  });

  it('changes when the overlay repeats the same step and message', () => {
    const again = 'The model was resized, so it’s been shrunk again…';
    expect(
      bonkCalibrationPosition(status({ step: 'step1', message: again, rev: 3 }, 'a')),
    ).not.toBe(bonkCalibrationPosition(status({ step: 'step1', message: again, rev: 4 }, 'a')));
  });

  it('changes with the step, the message or the overlay copy, and not otherwise', () => {
    const base = bonkCalibrationPosition(status({ step: 'step1', message: null, rev: 2 }, 'a'));
    expect(bonkCalibrationPosition(status({ step: 'step1', message: null, rev: 2 }, 'a'))).toBe(
      base,
    );
    expect(bonkCalibrationPosition(status({ step: 'step2', message: null, rev: 2 }, 'a'))).not.toBe(
      base,
    );
    expect(bonkCalibrationPosition(status({ step: 'step1', message: 'x', rev: 2 }, 'a'))).not.toBe(
      base,
    );
    // A reloaded overlay counts from 0 again, so the same count from another copy still differs.
    expect(bonkCalibrationPosition(status({ step: 'step1', message: null, rev: 2 }, 'b'))).not.toBe(
      base,
    );
  });

  it('works with an overlay that sends no count, and with no overlay', () => {
    expect(bonkCalibrationPosition(status({ step: 'step1', message: null }))).toBe(
      bonkCalibrationPosition(status({ step: 'step1', message: null })),
    );
    expect(bonkCalibrationPosition(null)).not.toBe(
      bonkCalibrationPosition(status({ step: 'step1', message: null })),
    );
  });
});

describe('built-in items', () => {
  it('tells built-ins from uploads', () => {
    expect(isBuiltinBonkItem(TWITCH_BONK_DEFAULT_ITEMS[0]!)).toBe(true);
    expect(isBuiltinBonkItem(custom())).toBe(false);
    expect(isBuiltinBonkItem(custom({ id: 'frog', image: 'builtin:duck' }))).toBe(false);
  });

  it('restores every built-in as it ships and keeps custom items after them', () => {
    const changed = TWITCH_BONK_DEFAULT_ITEMS.slice(2).map((item) => ({
      ...item,
      enabled: false,
      weight: 5,
    }));
    const items = [custom(), ...changed];
    expect(bonkBuiltinsChanged(items)).toBe(true);
    const restored = restoreBuiltinBonkItems(items);
    expect(restored).toEqual([...TWITCH_BONK_DEFAULT_ITEMS, custom()]);
    expect(bonkBuiltinsChanged(restored)).toBe(false);
    // Copies, so editing one never changes the shipped defaults.
    expect(restored[0]).not.toBe(TWITCH_BONK_DEFAULT_ITEMS[0]);
  });

  it('explains images the overlay can’t load', () => {
    expect(bonkImageProblem('builtin:frog')).toBeNull();
    expect(bonkImageProblem(upload)).toBeNull();
    expect(bonkImageProblem('')).toMatch(/^Upload/);
    expect(bonkImageProblem('https://imgur.com/x.png')).toMatch(/^Use the Upload button/);
  });
});

describe('status helpers', () => {
  it('describes each VTube Studio state with the port', () => {
    expect(bonkVtsInfo('connected', 8001).tone).toBe('good');
    expect(bonkVtsInfo('authorizing', 8001)).toMatchObject({ tone: 'warn' });
    expect(bonkVtsInfo('denied', 8001).tone).toBe('bad');
    expect(bonkVtsInfo('offline', 8123).hint).toContain('8123');
    expect(bonkVtsInfo('connecting', 8123).hint).toContain('8123');
  });

  it('polls faster while calibrating', () => {
    expect(bonkCalibrating('step1')).toBe(true);
    expect(bonkCalibrating('step2')).toBe(true);
    expect(bonkCalibrating('saving')).toBe(true);
    expect(bonkCalibrating('done')).toBe(false);
    expect(bonkCalibrating(undefined)).toBe(false);
    expect(bonkStatusRefreshMs(true)).toBeLessThan(bonkStatusRefreshMs(false));
  });

  it('says how long ago the overlay checked in', () => {
    const now = 1_000_000_000;
    expect(bonkAgo(now - 1000, now)).toBe('just now');
    expect(bonkAgo(now - 12_000, now)).toBe('12s ago');
    expect(bonkAgo(now - 180_000, now)).toBe('3m ago');
    // A clock slightly ahead still reads as now.
    expect(bonkAgo(now + 5000, now)).toBe('just now');
  });
});
