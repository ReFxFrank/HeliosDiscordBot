import { describe, expect, it, vi } from 'vitest';
import {
  BONK_EVENTS_KEPT,
  BONK_HOTKEYS_MAX,
  BONK_EVENT_MAX_AGE_MS,
  BONK_PUSH_LUA,
  TWITCH_BONK_BUILTIN_ITEMS,
  TWITCH_BONK_MAX_SOUNDS,
  TWITCH_BONK_SOUND_LABELS,
  TWITCH_BONK_SOUNDS,
  bonkBitGems,
  bonkBuiltinImage,
  bonkCustomSoundId,
  bonkEventsAfter,
  bonkEventsKey,
  bonkGemTier,
  bonkHotkeyEvent,
  bonkHotkeyMissing,
  bonkImagePath,
  bonkOverlayKey,
  bonkSeqKey,
  bonkSoundPath,
  findBonkHotkey,
  isBonkSoundRef,
  parseBonkHotkeyList,
  modelActionDefaultsForHotkey,
  modelHotkeyLength,
  TWITCH_MODEL_KNOWN_LENGTHS,
  parseBonkOverlayStatus,
  pushBonkEvent,
} from './twitchBonk';

describe('bonkImagePath', () => {
  it('serves built-in items from /bonk', () => {
    expect(bonkImagePath('builtin:frog')).toBe('/bonk/frog.svg');
    expect(bonkImagePath(' builtin:hammer ')).toBe('/bonk/hammer.svg');
    for (const item of TWITCH_BONK_BUILTIN_ITEMS) {
      expect(bonkImagePath(bonkBuiltinImage(item.id))).toBe(`/bonk/${item.id}.svg`);
    }
    expect(bonkImagePath('builtin:rocket')).toBeNull();
    expect(bonkImagePath('builtin:../secret')).toBeNull();
  });

  it('accepts this dashboard’s uploads, with or without the host', () => {
    const id = 'abcdefghij0123456789';
    expect(bonkImagePath(`/media/${id}.png`)).toBe(`/media/${id}.png`);
    expect(bonkImagePath(`https://dash.example.com/media/${id}.webp`)).toBe(`/media/${id}.webp`);
    expect(bonkImagePath(`http://localhost:3000/media/${id}.gif?x=1`)).toBe(`/media/${id}.gif`);
  });

  it('refuses anything else', () => {
    expect(bonkImagePath('')).toBeNull();
    expect(bonkImagePath('https://evil.example.com/frog.png')).toBeNull();
    expect(bonkImagePath('/media/short.png')).toBeNull();
    expect(bonkImagePath('/media/abcdefghij0123456789.svg')).toBeNull();
    expect(bonkImagePath('/media/ABCDEFGHIJ0123456789.png')).toBeNull();
    expect(bonkImagePath('/media/abcdefghij0123456789.png/../x')).toBeNull();
    expect(bonkImagePath('javascript:alert(1)')).toBeNull();
    expect(bonkImagePath('https://[bad')).toBeNull();
    // A sound is never thrown as a picture.
    expect(bonkImagePath('/media/abcdefghij0123456789.mp3')).toBeNull();
  });
});

describe('bonk sound choices', () => {
  it('knows the shapes a sound choice can take', () => {
    for (const sound of TWITCH_BONK_SOUNDS) expect(isBonkSoundRef(sound)).toBe(true);
    expect(isBonkSoundRef('default')).toBe(true);
    expect(isBonkSoundRef('random')).toBe(true);
    expect(isBonkSoundRef('custom:boop-2')).toBe(true);
    expect(isBonkSoundRef('custom:' + 'a'.repeat(40))).toBe(true);
  });

  it('refuses anything else', () => {
    for (const value of [
      '',
      'Bonk',
      'custom:',
      'custom:Boop',
      'custom:a b',
      'custom:../x',
      'custom:' + 'a'.repeat(41),
      'https://evil.example/x.mp3',
      null,
      undefined,
      3,
      { sound: 'bonk' },
    ]) {
      expect(isBonkSoundRef(value)).toBe(false);
    }
  });

  it('reads the uploaded sound’s id out of a custom choice', () => {
    expect(bonkCustomSoundId('custom:boop')).toBe('boop');
    expect(bonkCustomSoundId('custom:a-1')).toBe('a-1');
    expect(bonkCustomSoundId('bonk')).toBeNull();
    expect(bonkCustomSoundId('random')).toBeNull();
    expect(bonkCustomSoundId('default')).toBeNull();
    expect(bonkCustomSoundId('custom:')).toBeNull();
    expect(bonkCustomSoundId('custom:Nope')).toBeNull();
  });

  it('labels every built-in sound and allows a sensible number of uploads', () => {
    for (const sound of TWITCH_BONK_SOUNDS) expect(TWITCH_BONK_SOUND_LABELS[sound]).toBeTruthy();
    expect(TWITCH_BONK_MAX_SOUNDS).toBe(20);
    // The !ribbit check-in's default sound, also usable for items.
    expect(TWITCH_BONK_SOUND_LABELS.ribbit).toBe('Ribbit');
    expect(isBonkSoundRef('ribbit')).toBe(true);
    // "No sound" stays last in the pickers.
    expect(TWITCH_BONK_SOUNDS.at(-1)).toBe('none');
  });
});

describe('bonkSoundPath', () => {
  const id = 'abcdefghij0123456789';

  it('accepts this dashboard’s sound uploads, with or without the host', () => {
    expect(bonkSoundPath(`/media/${id}.mp3`)).toBe(`/media/${id}.mp3`);
    expect(bonkSoundPath(` /media/${id}.ogg `)).toBe(`/media/${id}.ogg`);
    expect(bonkSoundPath(`https://dash.example.com/media/${id}.wav`)).toBe(`/media/${id}.wav`);
    expect(bonkSoundPath(`http://localhost:3000/media/${id}.mp3?x=1`)).toBe(`/media/${id}.mp3`);
  });

  it('refuses images and anything else', () => {
    expect(bonkSoundPath('')).toBeNull();
    expect(bonkSoundPath(`/media/${id}.png`)).toBeNull();
    expect(bonkSoundPath(`/media/${id}.m4a`)).toBeNull();
    expect(bonkSoundPath('/media/short.mp3')).toBeNull();
    expect(bonkSoundPath('/media/ABCDEFGHIJ0123456789.mp3')).toBeNull();
    expect(bonkSoundPath(`/media/${id}.mp3/../x`)).toBeNull();
    expect(bonkSoundPath('https://evil.example.com/boop.mp3')).toBeNull();
    expect(bonkSoundPath('javascript:alert(1)')).toBeNull();
    expect(bonkSoundPath('data:audio/mpeg;base64,AAAA')).toBeNull();
    expect(bonkSoundPath('https://[bad')).toBeNull();
  });
});

describe('bonkBitGems', () => {
  it('throws the biggest tiers first, each worth at least perItem', () => {
    expect(bonkBitGems(1250, 100, 30)).toEqual([1000, 100, 100]);
    expect(bonkBitGems(16_100, 100, 30)).toEqual([10000, 5000, 1000, 100]);
    expect(bonkBitGems(500, 100, 30)).toEqual([100, 100, 100, 100, 100]);
  });

  it('caps the number of gems', () => {
    expect(bonkBitGems(1000, 1, 3)).toEqual([1000]);
    expect(bonkBitGems(999, 1, 3)).toEqual([100, 100, 100]);
    expect(bonkBitGems(100_000, 100, 4)).toEqual([10000, 10000, 10000, 10000]);
  });

  it('still throws one gem for a small cheer', () => {
    expect(bonkBitGems(50, 100, 30)).toEqual([1]);
    expect(bonkBitGems(1, 100, 30)).toEqual([1]);
    expect(bonkBitGems(150, 100, 30)).toEqual([100]);
  });

  it('pictures a perItem between tiers as its tier', () => {
    // 250-bit units shown as the 100 gem.
    expect(bonkBitGems(600, 250, 30)).toEqual([100, 100]);
  });

  it('throws nothing for nothing', () => {
    expect(bonkBitGems(0, 100, 30)).toEqual([]);
    expect(bonkBitGems(-5, 100, 30)).toEqual([]);
    expect(bonkBitGems(500, 100, 0)).toEqual([]);
  });

  it('maps bits to the tier they fall in', () => {
    expect(bonkGemTier(1)).toBe(1);
    expect(bonkGemTier(99)).toBe(1);
    expect(bonkGemTier(100)).toBe(100);
    expect(bonkGemTier(4999)).toBe(1000);
    expect(bonkGemTier(50_000)).toBe(10000);
    expect(bonkGemTier(0)).toBe(1);
  });
});

describe('pushBonkEvent', () => {
  it('runs the push script with the channel’s keys and the event body', async () => {
    const redis = { eval: vi.fn(async () => 7) };
    const seq = await pushBonkEvent(
      redis,
      'g1',
      { type: 'bonk', kind: 'single', count: 1, source: 'command', by: 'A' },
      1234,
    );
    expect(seq).toBe(7);
    expect(redis.eval).toHaveBeenCalledWith(
      BONK_PUSH_LUA,
      2,
      bonkEventsKey('g1'),
      bonkSeqKey('g1'),
      JSON.stringify({
        at: 1234,
        type: 'bonk',
        kind: 'single',
        count: 1,
        source: 'command',
        by: 'A',
      }),
      BONK_EVENTS_KEPT,
      600,
    );
  });

  it('builds a body the script can prefix with the sequence number', async () => {
    const redis = { eval: vi.fn(async (..._args: unknown[]) => '3') };
    expect(await pushBonkEvent(redis, 'g1', { type: 'calibrate', step: 'next' }, 5)).toBe(3);
    const body = redis.eval.mock.calls[0]?.[4] as string;
    // What the Lua does: '{"seq":N,' .. body without its opening brace.
    const event = JSON.parse(`{"seq":3,${body.slice(1)}`) as Record<string, unknown>;
    expect(event).toEqual({ seq: 3, at: 5, type: 'calibrate', step: 'next' });
  });

  it('carries a check-in sound with its own volume', async () => {
    const redis = { eval: vi.fn(async (..._args: unknown[]) => 4) };
    await pushBonkEvent(
      redis,
      'g1',
      { type: 'sound', sound: 'ribbit', volume: 80, source: 'checkin', by: 'Hopper' },
      9,
    );
    const body = JSON.parse(redis.eval.mock.calls[0]?.[4] as string) as Record<string, unknown>;
    expect(body).toEqual({
      at: 9,
      type: 'sound',
      sound: 'ribbit',
      volume: 80,
      source: 'checkin',
      by: 'Hopper',
    });
  });

  it('keeps the keys per channel', () => {
    expect(bonkEventsKey('g1')).toBe('twitchbonk:events:g1');
    expect(bonkSeqKey('g1')).toBe('twitchbonk:seq:g1');
    expect(bonkOverlayKey('g1')).toBe('twitchbonk:overlay:g1');
  });
});

describe('bonkEventsAfter', () => {
  const NOW = 1_000_000;
  const line = (seq: number, at = NOW, extra: Record<string, unknown> = {}) =>
    JSON.stringify({ seq, at, type: 'reload', ...extra });

  it('returns fresh events after the given one, oldest first', () => {
    const raw = [line(5), line(3), line(4), line(6)];
    expect(bonkEventsAfter(raw, 3, NOW).map((e) => e.seq)).toEqual([4, 5, 6]);
    expect(bonkEventsAfter(raw, 6, NOW)).toEqual([]);
  });

  it('skips stale and broken lines', () => {
    const raw = [
      line(1, NOW - BONK_EVENT_MAX_AGE_MS - 1),
      line(2, NOW - BONK_EVENT_MAX_AGE_MS),
      'not json',
      'null',
      JSON.stringify({ at: NOW, type: 'reload' }),
      JSON.stringify({ seq: '9', at: NOW }),
      line(3),
    ];
    expect(bonkEventsAfter(raw, 0, NOW).map((e) => e.seq)).toEqual([2, 3]);
  });

  it('keeps the event’s fields', () => {
    const [event] = bonkEventsAfter(
      [
        line(1, NOW, {
          type: 'bonk',
          kind: 'barrage',
          count: 4,
          source: 'raid',
          by: 'R',
          raiderId: 'r1',
        }),
      ],
      0,
      NOW,
    );
    expect(event).toEqual({
      seq: 1,
      at: NOW,
      type: 'bonk',
      kind: 'barrage',
      count: 4,
      source: 'raid',
      by: 'R',
      raiderId: 'r1',
    });
  });
});

describe('parseBonkOverlayStatus', () => {
  it('reads a heartbeat', () => {
    const status = {
      at: 42,
      vts: 'connected',
      model: { id: 'm1', name: 'Frog' },
      calibrated: true,
      calibration: { step: 'step2', message: 'Drag your model' },
    };
    expect(parseBonkOverlayStatus(JSON.stringify(status))).toEqual(status);
  });

  it('fills in or cleans unknown parts', () => {
    expect(
      parseBonkOverlayStatus(
        JSON.stringify({
          at: 1,
          vts: 'hacked',
          model: { id: 3 },
          calibrated: 'yes',
          calibration: { step: 'whatever', message: 'x'.repeat(400) },
        }),
      ),
    ).toEqual({
      at: 1,
      vts: 'offline',
      model: null,
      calibrated: false,
      calibration: { step: 'idle', message: 'x'.repeat(300) },
    });
    expect(parseBonkOverlayStatus(JSON.stringify({ at: 1 }))).toEqual({
      at: 1,
      vts: 'offline',
      model: null,
      calibrated: false,
      calibration: { step: 'idle', message: null },
    });
  });

  it('returns null for nothing or garbage', () => {
    expect(parseBonkOverlayStatus(null)).toBeNull();
    expect(parseBonkOverlayStatus('')).toBeNull();
    expect(parseBonkOverlayStatus('{')).toBeNull();
    expect(parseBonkOverlayStatus('null')).toBeNull();
    expect(parseBonkOverlayStatus(JSON.stringify({ vts: 'connected' }))).toBeNull();
  });
});

describe('model action hotkeys', () => {
  const model = [
    {
      id: 'a13db8ebdabb419b96be82a9a9d3ad81',
      name: 'Anim Gift',
      type: 'TriggerAnimation',
      file: 'Anim Gift.motion3.json',
    },
    {
      id: '59905eb600ae413b83355a62c5a0aa09',
      name: 'EXP - Hair OFF',
      type: 'ToggleExpression',
      file: 'EXP - Hair OFF.exp3.json',
    },
    {
      id: 'ffffffffffffffffffffffffffffffff',
      name: 'anim gift',
      type: 'TriggerAnimation',
      file: '',
    },
  ];

  it('finds a hotkey by id, then exact name, then name ignoring case', () => {
    expect(
      findBonkHotkey(model, { id: 'ffffffffffffffffffffffffffffffff', name: 'Anim Gift' })?.id,
    ).toBe('ffffffffffffffffffffffffffffffff');
    // A re-imported model has new ids: the name still finds it, exact match first.
    expect(
      findBonkHotkey(model, { id: '00000000000000000000000000000000', name: 'Anim Gift' })?.id,
    ).toBe('a13db8ebdabb419b96be82a9a9d3ad81');
    expect(findBonkHotkey(model, { id: '', name: ' exp - hair off ' })?.id).toBe(
      '59905eb600ae413b83355a62c5a0aa09',
    );
    expect(findBonkHotkey(model, { id: '', name: 'Anim Shake' })).toBeNull();
    expect(findBonkHotkey(model, { id: '', name: '  ' })).toBeNull();
    expect(
      findBonkHotkey([], { id: 'a13db8ebdabb419b96be82a9a9d3ad81', name: 'Anim Gift' }),
    ).toBeNull();
  });

  it('only sends the expression part for expressions', () => {
    const expression = { mode: 'timed' as const, seconds: 30 };
    expect(
      bonkHotkeyEvent(
        { hotkey: { id: 'x', name: 'Anim Shake' }, kind: 'animation', expression },
        'command',
        'Froggo',
      ),
    ).toEqual({
      type: 'hotkey',
      hotkey: { id: 'x', name: 'Anim Shake' },
      kind: 'animation',
      length: 5,
      source: 'command',
      by: 'Froggo',
    });
    expect(
      bonkHotkeyEvent(
        { hotkey: { id: '', name: 'EXP - Hair OFF' }, kind: 'expression', expression },
        'dashboard',
        'Dashboard',
      ),
    ).toMatchObject({ kind: 'expression', expression: { mode: 'timed', seconds: 30 } });
  });

  it('carries the action’s length, 5 when it has none', () => {
    const expression = { mode: 'timed' as const, seconds: 30 };
    const base = { hotkey: { id: '', name: 'Anim Shake' }, kind: 'animation' as const, expression };
    expect(bonkHotkeyEvent({ ...base, length: 8 }, 'command', 'x').length).toBe(8);
    expect(bonkHotkeyEvent(base, 'command', 'x').length).toBe(5);
  });

  it('knows the Type-H4 animation lengths and picks defaults for a hotkey', () => {
    expect(TWITCH_MODEL_KNOWN_LENGTHS['Anim Shake']).toBe(8);
    expect(modelHotkeyLength('anim head pat ')).toBe(5);
    expect(modelHotkeyLength('Anim Unknown')).toBe(5);
    expect(modelActionDefaultsForHotkey({ name: 'Anim Gift', type: 'TriggerAnimation' })).toEqual({
      kind: 'animation',
      length: 4.5,
      expression: { mode: 'timed', seconds: 30 },
    });
    expect(
      modelActionDefaultsForHotkey({ name: 'INTERACT - Squeeze', type: 'ToggleExpression' }),
    ).toEqual({ kind: 'expression', length: 5, expression: { mode: 'timed', seconds: 3 } });
    expect(
      modelActionDefaultsForHotkey({ name: 'interact - stop shake', type: 'ToggleExpression' })
        .expression.seconds,
    ).toBe(3);
    expect(
      modelActionDefaultsForHotkey({ name: 'EXP - Hair OFF', type: 'ToggleExpression' }),
    ).toMatchObject({ kind: 'expression', expression: { mode: 'timed', seconds: 30 } });
    expect(modelActionDefaultsForHotkey({ name: 'Foo', type: 'MoveModel' }).kind).toBe('other');
  });

  it('reads how many actions are waiting from a heartbeat', () => {
    const base = { at: 1, vts: 'connected' };
    expect(parseBonkOverlayStatus(JSON.stringify({ ...base, queued: 4.7 }))?.queued).toBe(4);
    expect(parseBonkOverlayStatus(JSON.stringify({ ...base, queued: -3 }))?.queued).toBe(0);
    expect(parseBonkOverlayStatus(JSON.stringify({ ...base, queued: 'x' }))).not.toHaveProperty(
      'queued',
    );
    expect(parseBonkOverlayStatus(JSON.stringify(base))).not.toHaveProperty('queued');
  });

  it('pushes a hotkey event like any other', async () => {
    const redis = { eval: vi.fn().mockResolvedValue(3) };
    const event = bonkHotkeyEvent(
      {
        hotkey: { id: '', name: 'Anim Gift' },
        kind: 'animation',
        expression: { mode: 'toggle', seconds: 1 },
      },
      'giftsub',
      'Froggo',
    );
    await pushBonkEvent(redis, 'g1', event, 1000);
    const body = JSON.parse(redis.eval.mock.calls[0]?.[4] as string) as Record<string, unknown>;
    expect(body).toEqual({ at: 1000, ...event });
  });

  it('cleans the hotkey list from a heartbeat', () => {
    expect(parseBonkHotkeyList(undefined)).toBeNull();
    expect(parseBonkHotkeyList('nope')).toBeNull();
    expect(
      parseBonkHotkeyList([
        { id: ' a1 ', name: ' Anim Gift ', type: 'TriggerAnimation', file: 'gift.motion3.json' },
        { id: 'a2', name: 'n'.repeat(100), type: 7 },
        { id: '', name: 'no id' },
        { id: 'a3' },
        null,
        'garbage',
      ]),
    ).toEqual([
      { id: 'a1', name: 'Anim Gift', type: 'TriggerAnimation', file: 'gift.motion3.json' },
      { id: 'a2', name: 'n'.repeat(64), type: '', file: '' },
    ]);
    const many = Array.from({ length: 500 }, (_, index) => ({
      id: `h${index}`,
      name: `Hotkey ${index}`,
    }));
    expect(parseBonkHotkeyList(many)).toHaveLength(BONK_HOTKEYS_MAX);
    // The overlay's own working list can keep them all.
    expect(parseBonkHotkeyList(many, Infinity)).toHaveLength(500);
  });

  it('says when the heartbeat’s hotkey list is only part of the model’s', () => {
    const base = {
      at: 5,
      vts: 'connected',
      model: { id: 'm1', name: 'Big' },
      calibrated: false,
      calibration: { step: 'idle', message: null },
    };
    const many = Array.from({ length: BONK_HOTKEYS_MAX + 1 }, (_, index) => ({
      id: `h${index}`,
      name: `Hotkey ${index}`,
    }));
    const cut = parseBonkOverlayStatus(JSON.stringify({ ...base, hotkeys: many }));
    expect(cut?.hotkeys).toHaveLength(BONK_HOTKEYS_MAX);
    expect(cut?.hotkeysTruncated).toBe(true);
    // The overlay cut it itself (to fit the heartbeat).
    expect(
      parseBonkOverlayStatus(
        JSON.stringify({ ...base, hotkeys: [model[0]], hotkeysTruncated: true }),
      )?.hotkeysTruncated,
    ).toBe(true);
    const whole = parseBonkOverlayStatus(JSON.stringify({ ...base, hotkeys: [model[0]] }));
    expect(whole).not.toHaveProperty('hotkeysTruncated');
    // Without a list the flag means nothing.
    expect(
      parseBonkOverlayStatus(JSON.stringify({ ...base, hotkeysTruncated: true })),
    ).not.toHaveProperty('hotkeysTruncated');
    // Only a whole list can say a hotkey is missing.
    const gift = { id: '', name: 'Anim Gift' };
    const shake = { id: '', name: 'Anim Shake' };
    expect(bonkHotkeyMissing(whole!, gift)).toBe(false);
    expect(bonkHotkeyMissing(whole!, shake)).toBe(true);
    expect(bonkHotkeyMissing({ ...whole!, hotkeysTruncated: true }, shake)).toBe(false);
    expect(bonkHotkeyMissing({}, shake)).toBe(false);
  });

  it('keeps the hotkeys in the heartbeat, and leaves them out when the overlay sends none', () => {
    const base = {
      at: 5,
      vts: 'connected',
      model: { id: 'm1', name: 'Type-H4' },
      calibrated: false,
      calibration: { step: 'idle', message: null },
    };
    expect(parseBonkOverlayStatus(JSON.stringify({ ...base, hotkeys: [model[0]] }))).toEqual({
      ...base,
      hotkeys: [model[0]],
    });
    expect(parseBonkOverlayStatus(JSON.stringify({ ...base, hotkeys: [] }))?.hotkeys).toEqual([]);
    expect(parseBonkOverlayStatus(JSON.stringify(base))).not.toHaveProperty('hotkeys');
    expect(parseBonkOverlayStatus(JSON.stringify({ ...base, hotkeys: 'lots' }))).not.toHaveProperty(
      'hotkeys',
    );
  });
});
