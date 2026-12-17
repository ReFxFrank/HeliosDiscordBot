import { describe, expect, it, vi } from 'vitest';
import {
  BONK_OVERLAY_TTL_SECONDS,
  twitchChatConfigSchema,
  type TwitchBonkConfig,
} from '@refx/shared';
import {
  BONK_CALIBRATED_MODELS_ORDER,
  BONK_HEARTBEAT_LUA,
  BONK_HEARTBEAT_STALE_MS,
  BONK_MAX_BODY_BYTES,
  BONK_MAX_RAIDER_EMOTES,
  BONK_RAIDER_RETRY_MS,
  BONK_RAIDER_TTL_MS,
  BONK_TEST_RAIDERS,
  bonkCalibrationMap,
  bonkCalibrationProblem,
  bonkEmoteStamp,
  bonkEmoteUrls,
  bonkHash,
  bonkHeartbeatArgs,
  bonkHeartbeatJson,
  bonkHeartbeatReplaces,
  bonkModelName,
  bonkOverlayItems,
  bonkOverlayRank,
  bonkOverlaySounds,
  bonkOverlayStatusFrom,
  bonkSettingsVersion,
  bonkTestThrow,
  buildBonkSettings,
  createRaiderEmoteCache,
  freshBonkOverlayStatus,
  isBonkTest,
  parseBonkCalibrationData,
  parseBonkOverlayReport,
  parseBonkOverlayRequest,
  raiderEmoteUrls,
  type BonkSettingsInput,
} from './twitch-bonk';
import { bonkHotkeysForReport } from './bonk-hotkeys';

const MODEL = 'a1b2c3d4e5f60718293a4b5c6d7e8f90';
const CAL = { min: { x: 0.1, y: -0.4 }, max: { x: 0.3, y: -1.2 } };

const bonkConfig = (patch: Record<string, unknown> = {}): TwitchBonkConfig =>
  twitchChatConfigSchema.parse({ bonk: patch }).bonk;

const report = {
  vts: 'connected',
  model: { id: MODEL, name: 'Ribbit' },
  calibrated: true,
  calibration: { step: 'idle', message: null },
};

const input = (patch: Partial<BonkSettingsInput> = {}): BonkSettingsInput => ({
  on: true,
  bonk: bonkConfig(),
  channel: 'ribbit',
  calibrations: [{ modelId: MODEL, data: CAL }],
  ...patch,
});

describe('parseBonkCalibrationData', () => {
  it('accepts two finite samples', () => {
    expect(parseBonkCalibrationData(CAL)).toEqual(CAL);
  });

  it('drops extra fields', () => {
    expect(
      parseBonkCalibrationData({ min: { x: 1, y: 2, z: 3 }, max: { x: -1, y: -2 }, extra: true }),
    ).toEqual({ min: { x: 1, y: 2 }, max: { x: -1, y: -2 } });
  });

  it('rejects missing, non-numeric, infinite and far-off values', () => {
    expect(parseBonkCalibrationData(null)).toBeNull();
    expect(parseBonkCalibrationData([])).toBeNull();
    expect(parseBonkCalibrationData({ min: CAL.min })).toBeNull();
    expect(parseBonkCalibrationData({ ...CAL, min: { x: '1', y: 0 } })).toBeNull();
    expect(parseBonkCalibrationData({ ...CAL, min: { x: Number.NaN, y: 0 } })).toBeNull();
    expect(parseBonkCalibrationData({ ...CAL, max: { x: Infinity, y: 0 } })).toBeNull();
    expect(parseBonkCalibrationData({ ...CAL, max: { x: 10.01, y: 0 } })).toBeNull();
    expect(parseBonkCalibrationData({ ...CAL, max: { x: 0, y: -10.5 } })).toBeNull();
    expect(parseBonkCalibrationData({ ...CAL, max: { x: 10, y: -10 } })).not.toBeNull();
  });
});

describe('bonkModelName', () => {
  it('trims and limits the name', () => {
    expect(bonkModelName('  Ribbit  ')).toBe('Ribbit');
    expect(bonkModelName('')).toBeNull();
    expect(bonkModelName('   ')).toBeNull();
    expect(bonkModelName('x'.repeat(100))).toBe('x'.repeat(100));
    expect(bonkModelName('x'.repeat(101))).toBeNull();
    expect(bonkModelName(5)).toBeNull();
  });
});

describe('parseBonkOverlayReport', () => {
  it('reads a full report', () => {
    expect(parseBonkOverlayReport(report)).toEqual(report);
  });

  it('carries how many model actions are waiting, as a whole number in range', () => {
    expect(parseBonkOverlayReport({ ...report, queued: 12 })?.queued).toBe(12);
    expect(parseBonkOverlayReport({ ...report, queued: 3.7 })?.queued).toBe(3);
    expect(parseBonkOverlayReport({ ...report, queued: -5 })?.queued).toBe(0);
    expect(parseBonkOverlayReport({ ...report, queued: 99999 })?.queued).toBe(1000);
    expect(parseBonkOverlayReport({ ...report, queued: 'lots' })).not.toHaveProperty('queued');
    expect(parseBonkOverlayReport(report)).not.toHaveProperty('queued');
  });

  it('carries what the overlay sees in OBS for the Frog Deck, checked', () => {
    const obs = {
      state: 'connected',
      scene: 'Live',
      scenes: ['Live', 'BRB'],
      inputs: [{ name: 'Mic/Aux', muted: true }],
      media: [],
      items: [],
      streaming: true,
      results: [{ id: 'press-0001', ok: true, message: 'Stream ended.' }],
    };
    expect(parseBonkOverlayReport({ ...report, obs })?.obs).toEqual(obs);
    expect(parseBonkOverlayReport({ ...report, obs: { state: 'pwned' } })?.obs).toBeUndefined();
    expect(parseBonkOverlayReport(report)).not.toHaveProperty('obs');
  });

  it('needs a known VTube Studio state', () => {
    expect(parseBonkOverlayReport({ ...report, vts: 'sleeping' })).toBeNull();
    expect(parseBonkOverlayReport({ ...report, vts: undefined })).toBeNull();
    expect(parseBonkOverlayReport('connected')).toBeNull();
  });

  it('is forgiving about the rest', () => {
    expect(
      parseBonkOverlayReport({
        vts: 'offline',
        model: { id: 'has spaces', name: 'x' },
        calibrated: 'yes',
        calibration: { step: 'step9', message: 42 },
      }),
    ).toEqual({
      vts: 'offline',
      model: null,
      calibrated: false,
      calibration: { step: 'idle', message: null },
    });
  });

  it('names a model without a name by its id and caps long text', () => {
    const parsed = parseBonkOverlayReport({
      ...report,
      model: { id: MODEL },
      calibration: { step: 'step1', message: `  ${'m'.repeat(400)}  ` },
    });
    expect(parsed?.model).toEqual({ id: MODEL, name: MODEL });
    expect(parsed?.calibration.step).toBe('step1');
    expect(parsed?.calibration.message).toHaveLength(300);
  });

  it('keeps the calibration rev and the instance id', () => {
    const parsed = parseBonkOverlayReport({
      ...report,
      calibration: { step: 'step2', message: null, rev: 7 },
      instance: '1b4e28ba-2fa1-11d2-883f-0016d3cca427',
    });
    expect(parsed?.calibration).toEqual({ step: 'step2', message: null, rev: 7 });
    expect(parsed?.instance).toBe('1b4e28ba-2fa1-11d2-883f-0016d3cca427');
  });

  it('leaves out a bad rev or instance id instead of refusing the heartbeat', () => {
    for (const rev of [-1, 1.5, '3', Number.NaN, Infinity]) {
      const parsed = parseBonkOverlayReport({ ...report, calibration: { step: 'idle', rev } });
      expect(parsed).not.toBeNull();
      expect(parsed?.calibration).not.toHaveProperty('rev');
    }
    for (const instance of ['', 'has spaces', 'x'.repeat(65), 42, null]) {
      const parsed = parseBonkOverlayReport({ ...report, instance });
      expect(parsed).not.toBeNull();
      expect(parsed).not.toHaveProperty('instance');
    }
  });

  it('keeps the model’s hotkey list (cleaned), only alongside a model', () => {
    const hotkeys = [
      { id: 'ffcf66d18fb44cefb50bc8dcd9fd2fa3', name: 'Anim Shake', type: 'TriggerAnimation', file: 'Anim Shake.motion3.json' },
      { id: '', name: 'No id' },
      { name: 'Broken' },
    ];
    expect(parseBonkOverlayReport({ ...report, hotkeys })?.hotkeys).toEqual([hotkeys[0]]);
    expect(parseBonkOverlayReport({ ...report, hotkeys: [] })?.hotkeys).toEqual([]);
    expect(parseBonkOverlayReport(report)).not.toHaveProperty('hotkeys');
    expect(parseBonkOverlayReport({ ...report, hotkeys: 'lots' })).not.toHaveProperty('hotkeys');
    expect(parseBonkOverlayReport({ ...report, model: null, hotkeys })).not.toHaveProperty('hotkeys');
  });

  it('a poll with 200 hotkeys fits the body limit', () => {
    const hotkeys = Array.from({ length: 200 }, (_, i) => ({
      id: i.toString(16).padStart(32, '0'),
      name: 'x'.repeat(64),
      type: 'ToggleExpression',
      file: `${'y'.repeat(60)}.exp3.json`,
    }));
    // The overlay keeps its list under 24 KB, whatever the model.
    const { hotkeys: kept } = bonkHotkeysForReport(hotkeys);
    const body = JSON.stringify({ action: 'poll', after: 1, status: { ...report, hotkeys: kept } });
    expect(body.length).toBeLessThan(BONK_MAX_BODY_BYTES);
  });

  it('passes hotkeysTruncated through, only when true and alongside hotkeys', () => {
    const hotkeys = [{ id: 'ffcf66d18fb44cefb50bc8dcd9fd2fa3', name: 'Anim Shake', type: '', file: '' }];
    expect(parseBonkOverlayReport({ ...report, hotkeys, hotkeysTruncated: true })).toMatchObject({
      hotkeys,
      hotkeysTruncated: true,
    });
    for (const odd of [false, 'yes', 1, undefined]) {
      expect(parseBonkOverlayReport({ ...report, hotkeys, hotkeysTruncated: odd })).not.toHaveProperty(
        'hotkeysTruncated',
      );
    }
    expect(parseBonkOverlayReport({ ...report, hotkeysTruncated: true })).not.toHaveProperty(
      'hotkeysTruncated',
    );
  });
});

describe('parseBonkOverlayRequest', () => {
  it('reads a Frog Deck claim, with a press id only', () => {
    const id = '0f8e7d6c-5b4a-4392-8170-6f5e4d3c2b1a';
    expect(parseBonkOverlayRequest({ action: 'deck-claim', id })).toEqual({ action: 'deck-claim', id });
    expect(parseBonkOverlayRequest({ action: 'deck-claim', id: 'x' })).toBeNull();
    expect(parseBonkOverlayRequest({ action: 'deck-claim', id: 'A:B/../c-0000' })).toBeNull();
    expect(parseBonkOverlayRequest({ action: 'deck-claim' })).toBeNull();
  });

  it('reads a poll', () => {
    expect(parseBonkOverlayRequest({ action: 'poll', after: 12, status: report })).toEqual({
      action: 'poll',
      after: 12,
      status: report,
    });
    expect(parseBonkOverlayRequest({ action: 'poll', after: null, status: report })).toMatchObject({
      after: null,
    });
    expect(parseBonkOverlayRequest({ action: 'poll', status: report })).toMatchObject({
      after: null,
    });
  });

  it('rejects a poll with a bad number or status', () => {
    for (const after of [-1, 1.5, '3', Number.NaN, Number.MAX_VALUE]) {
      expect(parseBonkOverlayRequest({ action: 'poll', after, status: report })).toBeNull();
    }
    expect(parseBonkOverlayRequest({ action: 'poll', after: 1 })).toBeNull();
  });

  it('reads the goodbye beacon, with the instance id next to the status', () => {
    // What the overlay sends with navigator.sendBeacon on pagehide (the route
    // reads the text/plain body as JSON).
    const beacon = JSON.parse(
      JSON.stringify({
        action: 'poll',
        after: null,
        status: { ...report, vts: 'offline' },
        instance: 'abc-123',
      }),
    ) as unknown;
    expect(parseBonkOverlayRequest(beacon)).toEqual({
      action: 'poll',
      after: null,
      status: { ...report, vts: 'offline', instance: 'abc-123' },
    });
  });

  it('prefers the instance id inside the status, and ignores a bad one next to it', () => {
    expect(
      parseBonkOverlayRequest({
        action: 'poll',
        after: 1,
        status: { ...report, instance: 'inside' },
        instance: 'outside',
      }),
    ).toMatchObject({ status: { instance: 'inside' } });
    const bad = parseBonkOverlayRequest({ action: 'poll', after: 1, status: report, instance: '../x' });
    expect(bad).not.toBeNull();
    expect(bad && bad.action === 'poll' ? bad.status : null).not.toHaveProperty('instance');
  });

  it('reads a settings request', () => {
    expect(parseBonkOverlayRequest({ action: 'settings', junk: 1 })).toEqual({
      action: 'settings',
    });
  });

  it('reads a calibration', () => {
    expect(
      parseBonkOverlayRequest({
        action: 'calibration',
        modelId: MODEL,
        modelName: ' Ribbit ',
        data: CAL,
      }),
    ).toEqual({ action: 'calibration', modelId: MODEL, modelName: 'Ribbit', data: CAL });
  });

  it('rejects bad calibrations', () => {
    const good = { action: 'calibration', modelId: MODEL, modelName: 'Ribbit', data: CAL };
    expect(parseBonkOverlayRequest({ ...good, modelId: 'a'.repeat(65) })).toBeNull();
    expect(parseBonkOverlayRequest({ ...good, modelId: '../etc' })).toBeNull();
    expect(parseBonkOverlayRequest({ ...good, modelName: 'x'.repeat(101) })).toBeNull();
    expect(
      parseBonkOverlayRequest({ ...good, data: { min: CAL.min, max: { x: 99, y: 0 } } }),
    ).toBeNull();
  });

  it('rejects anything else', () => {
    expect(parseBonkOverlayRequest(null)).toBeNull();
    expect(parseBonkOverlayRequest([])).toBeNull();
    expect(parseBonkOverlayRequest('poll')).toBeNull();
    expect(parseBonkOverlayRequest({ action: 'delete' })).toBeNull();
  });
});

describe('overlay status', () => {
  it('stamps the report with the time', () => {
    const parsed = parseBonkOverlayReport(report);
    if (!parsed) throw new Error('report should parse');
    expect(bonkOverlayStatusFrom(parsed, 1000)).toEqual({ at: 1000, ...report });
  });

  it('counts a heartbeat only while it is fresh', () => {
    const status = { at: 10_000, ...report } as Parameters<typeof freshBonkOverlayStatus>[0];
    expect(freshBonkOverlayStatus(status, 10_000 + BONK_OVERLAY_TTL_SECONDS * 1000)).toBe(status);
    expect(freshBonkOverlayStatus(status, 10_001 + BONK_OVERLAY_TTL_SECONDS * 1000)).toBeNull();
    expect(freshBonkOverlayStatus(null, 0)).toBeNull();
  });

  it('stores the instance id and calibration rev with the heartbeat', () => {
    const parsed = parseBonkOverlayReport({
      ...report,
      calibration: { step: 'step1', message: null, rev: 3 },
      instance: 'obs-copy',
    });
    if (!parsed) throw new Error('report should parse');
    const stored = JSON.parse(bonkHeartbeatJson(bonkOverlayStatusFrom(parsed, 5))) as Record<
      string,
      unknown
    >;
    expect(stored).toMatchObject({
      at: 5,
      instance: 'obs-copy',
      calibration: { step: 'step1', rev: 3 },
      rank: 4,
    });
  });
});

describe('one heartbeat, several open copies', () => {
  type Status = Parameters<typeof bonkOverlayRank>[0] & { at: number };
  const NOW = 1_000_000;
  const status = (patch: Partial<Status> = {}): Status => ({
    at: NOW,
    vts: 'connected',
    model: { id: MODEL, name: 'Ribbit' },
    calibrated: true,
    calibration: { step: 'idle', message: null },
    ...patch,
  });
  const stored = (patch: Partial<Status> = {}) => bonkHeartbeatJson(status(patch));

  it('ranks how useful a report is', () => {
    expect(bonkOverlayRank(status({ calibration: { step: 'step1', message: null } }))).toBe(4);
    expect(bonkOverlayRank(status({ calibration: { step: 'saving', message: null } }))).toBe(4);
    expect(bonkOverlayRank(status({ calibration: { step: 'done', message: null } }))).toBe(3);
    expect(bonkOverlayRank(status())).toBe(3);
    expect(bonkOverlayRank(status({ model: null }))).toBe(2);
    expect(bonkOverlayRank(status({ vts: 'authorizing', model: null }))).toBe(1);
    expect(bonkOverlayRank(status({ vts: 'denied', model: null }))).toBe(1);
    expect(bonkOverlayRank(status({ vts: 'connecting', model: null }))).toBe(0);
    expect(bonkOverlayRank(status({ vts: 'offline', model: null }))).toBe(0);
  });

  it('prefers the copy that has OBS for the Frog Deck, all else equal', () => {
    const obs = { state: 'connected' as const, scene: 'Live', scenes: ['Live'], inputs: [], media: [], items: [], streaming: false, results: [] };
    expect(bonkOverlayRank(status({ obs }))).toBe(3.5);
    expect(bonkOverlayRank(status({ obs: { ...obs, state: 'unreachable' } }))).toBe(3);
    expect(bonkOverlayRank(status({ vts: 'offline', model: null, obs }))).toBe(0.5);
    // Never above a copy that's calibrating.
    expect(bonkOverlayRank(status({ obs }))).toBeLessThan(bonkOverlayRank(status({ calibration: { step: 'step1', message: null } })));
  });

  it('writes when there is no heartbeat, or it is unreadable', () => {
    expect(bonkHeartbeatReplaces(null, status({ vts: 'offline' }))).toBe(true);
    expect(bonkHeartbeatReplaces('not json', status({ vts: 'offline' }))).toBe(true);
    expect(bonkHeartbeatReplaces('[1]', status({ vts: 'offline' }))).toBe(true);
  });

  it('keeps the OBS copy’s fresh, connected heartbeat when a browser tab can’t reach VTube Studio', () => {
    const obs = stored({ instance: 'obs', at: NOW - 900 });
    for (const vts of ['authorizing', 'denied', 'connecting', 'offline'] as const) {
      expect(bonkHeartbeatReplaces(obs, status({ instance: 'tab', vts, model: null }))).toBe(false);
    }
    // Connected without a model is still worse.
    expect(bonkHeartbeatReplaces(obs, status({ instance: 'tab', model: null }))).toBe(false);
  });

  it('lets the copy that holds the heartbeat always update it, getting worse included', () => {
    const obs = stored({ instance: 'obs', at: NOW - 900 });
    expect(bonkHeartbeatReplaces(obs, status({ instance: 'obs', vts: 'connecting' }))).toBe(true);
  });

  it('takes the owner’s offline goodbye at once, but not another copy’s', () => {
    const obs = stored({ instance: 'obs', at: NOW - 500 });
    const goodbye = (instance: string) => status({ instance, vts: 'offline', model: null });
    expect(bonkHeartbeatReplaces(obs, goodbye('obs'))).toBe(true);
    expect(bonkHeartbeatReplaces(obs, goodbye('tab'))).toBe(false);
  });

  it('lets a better report from another copy take over', () => {
    const tab = stored({ instance: 'tab', vts: 'authorizing', model: null, at: NOW - 200 });
    expect(bonkHeartbeatReplaces(tab, status({ instance: 'obs' }))).toBe(true);
    const idle = stored({ instance: 'a', at: NOW - 200 });
    expect(
      bonkHeartbeatReplaces(
        idle,
        status({ instance: 'b', calibration: { step: 'step1', message: null } }),
      ),
    ).toBe(true);
  });

  it('keeps a tie with the copy that holds it, so two connected copies don’t take turns', () => {
    const a = stored({ instance: 'a', at: NOW - 200 });
    expect(bonkHeartbeatReplaces(a, status({ instance: 'b' }))).toBe(false);
  });

  it('hands over once the holder has gone quiet', () => {
    const at = NOW - BONK_HEARTBEAT_STALE_MS;
    expect(bonkHeartbeatReplaces(stored({ instance: 'obs', at }), status({ instance: 'tab', vts: 'offline' }))).toBe(false);
    expect(
      bonkHeartbeatReplaces(stored({ instance: 'obs', at: at - 1 }), status({ instance: 'tab', vts: 'offline' })),
    ).toBe(true);
  });

  it('treats copies without an id (an older overlay) as one copy', () => {
    const old = JSON.stringify({ at: NOW - 100, ...report });
    expect(bonkHeartbeatReplaces(old, status({ vts: 'offline' }))).toBe(true);
    // A stored heartbeat without a rank counts as the lowest.
    expect(bonkHeartbeatReplaces(old, status({ instance: 'new', model: null }))).toBe(true);
    expect(bonkHeartbeatReplaces(old, status({ instance: 'new', vts: 'offline' }))).toBe(false);
  });

  it('passes the script what it compares', () => {
    const next = status({ instance: 'obs', vts: 'authorizing', model: null });
    const args = bonkHeartbeatArgs(next, NOW);
    expect(args).toEqual([
      bonkHeartbeatJson(next),
      'obs',
      1,
      NOW,
      BONK_HEARTBEAT_STALE_MS,
      BONK_OVERLAY_TTL_SECONDS,
    ]);
    expect(bonkHeartbeatArgs(status(), NOW)[1]).toBe('');
    // The script compares the same things as bonkHeartbeatReplaces.
    expect(BONK_HEARTBEAT_LUA).toContain("instance ~= ARGV[2]");
    expect(BONK_HEARTBEAT_LUA).toContain('at >= tonumber(ARGV[4]) - tonumber(ARGV[5])');
    expect(BONK_HEARTBEAT_LUA).toContain('tonumber(ARGV[3]) <= rank');
    expect(BONK_HEARTBEAT_LUA).toContain("redis.call('SET', KEYS[1], ARGV[1], 'EX', tonumber(ARGV[6]))");
  });
});

describe('BONK_CALIBRATED_MODELS_ORDER', () => {
  it('lists models by name (ties by id), so recalibrating doesn’t move a row', () => {
    expect(BONK_CALIBRATED_MODELS_ORDER).toEqual([{ modelName: 'asc' }, { modelId: 'asc' }]);
  });
});

describe('bonkOverlayItems', () => {
  it('lists the enabled built-in items with their image paths', () => {
    const items = bonkOverlayItems(bonkConfig().items);
    expect(items.length).toBeGreaterThan(5);
    expect(items.find((item) => item.id === 'frog')).toEqual({
      id: 'frog',
      name: 'Frog',
      url: '/bonk/frog.svg',
      weight: 1,
      scale: 1,
      sound: 'boing',
    });
  });

  it('leaves out disabled items and images the overlay may not load', () => {
    const items = bonkOverlayItems([
      {
        id: 'a',
        name: 'A',
        image: 'builtin:frog',
        enabled: false,
        weight: 1,
        scale: 1,
        sound: 'bonk',
      },
      {
        id: 'b',
        name: 'B',
        image: 'https://evil.example/x.png',
        enabled: true,
        weight: 1,
        scale: 1,
        sound: 'bonk',
      },
      {
        id: 'c',
        name: 'C',
        image: 'https://dash.example/media/abcdefghij0123456789.png',
        enabled: true,
        weight: 3,
        scale: 2,
        sound: 'none',
      },
    ]);
    expect(items).toEqual([
      {
        id: 'c',
        name: 'C',
        url: '/media/abcdefghij0123456789.png',
        weight: 3,
        scale: 2,
        sound: 'none',
      },
    ]);
  });
});

const SOUND_ID = 'abcdefghij0123456789';
const SOUND_URL = `https://dash.example/media/${SOUND_ID}.mp3`;
const sound = (id: string, url: string = SOUND_URL, volume = 100) => ({
  id,
  name: id,
  url,
  volume,
});

describe('bonkOverlaySounds', () => {
  it('lists uploaded sounds as same-origin paths with their volume', () => {
    expect(
      bonkOverlaySounds([
        sound('boop', SOUND_URL, 40),
        sound('ogg', `/media/${SOUND_ID}.ogg`),
        sound('wav', ` https://other.host/media/${SOUND_ID}.wav `, 0),
      ]),
    ).toEqual([
      { id: 'boop', url: `/media/${SOUND_ID}.mp3`, volume: 40 },
      { id: 'ogg', url: `/media/${SOUND_ID}.ogg`, volume: 100 },
      { id: 'wav', url: `/media/${SOUND_ID}.wav`, volume: 0 },
    ]);
  });

  it('leaves out addresses the overlay may not load, and repeated ids', () => {
    expect(
      bonkOverlaySounds([
        sound('evil', 'https://evil.example/x.mp3'),
        sound('image', `/media/${SOUND_ID}.png`),
        sound('js', 'javascript:alert(1)'),
        sound('ok'),
        sound('ok', `/media/${SOUND_ID}.ogg`),
      ]),
    ).toEqual([{ id: 'ok', url: `/media/${SOUND_ID}.mp3`, volume: 100 }]);
  });

  it('keeps the volume within 0–100', () => {
    expect(
      bonkOverlaySounds([sound('a', SOUND_URL, 150), sound('b', SOUND_URL, -5)]).map(
        (s) => s.volume,
      ),
    ).toEqual([100, 0]);
    expect(bonkOverlaySounds([sound('a', SOUND_URL, Number.NaN)])[0]?.volume).toBe(100);
  });

  it('is empty when nothing is uploaded', () => {
    expect(bonkOverlaySounds([])).toEqual([]);
  });
});

describe('bonkCalibrationMap', () => {
  it('keeps the rows that check out', () => {
    expect(
      bonkCalibrationMap([
        { modelId: 'zz', data: CAL },
        { modelId: 'bad id', data: CAL },
        { modelId: 'aa', data: { min: 1 } },
        { modelId: 'mm', data: CAL },
      ]),
    ).toEqual({ mm: CAL, zz: CAL });
  });

  it('is in the same order whatever order the rows came in', () => {
    const a = bonkCalibrationMap([
      { modelId: 'b', data: CAL },
      { modelId: 'a', data: CAL },
    ]);
    const b = bonkCalibrationMap([
      { modelId: 'a', data: CAL },
      { modelId: 'b', data: CAL },
    ]);
    expect(JSON.stringify(a)).toBe(JSON.stringify(b));
  });
});

describe('settings', () => {
  it('builds the overlay settings from the config', () => {
    const settings = buildBonkSettings(
      input({ bonk: bonkConfig({ aim: { x: 40, y: 25 } }) }),
      null,
    );
    expect(settings).toMatchObject({
      on: true,
      vtsPort: 8001,
      volume: 60,
      itemSize: 110,
      side: 'both',
      closeEyes: true,
      aim: { x: 0.4, y: 0.25 },
      emotes: null,
      calibrations: { [MODEL]: CAL },
      sounds: [],
      defaultSound: 'bonk',
      varyPitch: true,
    });
    expect(settings.version).toBe(
      bonkSettingsVersion(input({ bonk: bonkConfig({ aim: { x: 40, y: 25 } }) })),
    );
  });

  it('carries the uploaded sounds, the default sound, pitch and each item’s choice', () => {
    const bonk = bonkConfig({
      sounds: [sound('boop', SOUND_URL, 70), sound('splosh', `/media/${SOUND_ID}.wav`)],
      defaultSound: 'custom:splosh',
      varyPitch: false,
      items: [
        { id: 'a', name: 'A', image: 'builtin:frog', sound: 'custom:boop' },
        { id: 'b', name: 'B', image: 'builtin:duck', sound: 'default' },
        { id: 'c', name: 'C', image: 'builtin:boot', sound: 'random' },
        { id: 'd', name: 'D', image: 'builtin:fish', sound: 'none' },
      ],
    });
    const settings = buildBonkSettings(input({ bonk }), null);
    expect(settings.sounds).toEqual([
      { id: 'boop', url: `/media/${SOUND_ID}.mp3`, volume: 70 },
      { id: 'splosh', url: `/media/${SOUND_ID}.wav`, volume: 100 },
    ]);
    expect(settings.defaultSound).toBe('custom:splosh');
    expect(settings.varyPitch).toBe(false);
    expect(settings.items.map((item) => item.sound)).toEqual([
      'custom:boop',
      'default',
      'random',
      'none',
    ]);
  });

  it('passes a dangling custom sound through for the overlay to fall back on', () => {
    // A config that skipped validation (or a sound whose address no longer
    // checks out): the item keeps its choice, the sound is just not listed.
    const bonk = {
      ...bonkConfig(),
      sounds: [sound('gone', 'https://evil.example/x.mp3')],
      defaultSound: 'custom:gone' as const,
      items: [
        {
          id: 'a',
          name: 'A',
          image: 'builtin:frog',
          enabled: true,
          weight: 1,
          scale: 1,
          sound: 'custom:missing' as const,
        },
      ],
    };
    const settings = buildBonkSettings(input({ bonk }), null);
    expect(settings.sounds).toEqual([]);
    expect(settings.defaultSound).toBe('custom:gone');
    expect(settings.items).toHaveLength(1);
    expect(settings.items[0]?.sound).toBe('custom:missing');
  });

  it('changes the version when the sounds or sound choices change', () => {
    const base = bonkConfig({ sounds: [sound('boop')] });
    const v = (bonk: TwitchBonkConfig) => bonkSettingsVersion(input({ bonk }));
    const versions = [
      v(bonkConfig()),
      v(base),
      v({ ...base, sounds: [sound('boop', SOUND_URL, 50)] }),
      v({ ...base, sounds: [sound('boop', `/media/${SOUND_ID}.ogg`)] }),
      v({ ...base, sounds: [sound('boop'), sound('two')] }),
      v({ ...base, defaultSound: 'custom:boop' }),
      v({ ...base, defaultSound: 'random' }),
      v({ ...base, varyPitch: false }),
      v({
        ...base,
        items: base.items.map((item, index) =>
          index === 0 ? { ...item, sound: 'custom:boop' as const } : item,
        ),
      }),
    ];
    expect(new Set(versions).size).toBe(versions.length);
    // A sound's display name isn't sent to the overlay, so it doesn't count.
    expect(v({ ...base, sounds: [{ ...sound('boop'), name: 'Renamed' }] })).toBe(v(base));
  });

  it('adds the emotes when they are on', () => {
    const on = input({ bonk: bonkConfig({ emotes: { enabled: true, weight: 4 } }) });
    expect(buildBonkSettings(on, ['https://a', 'https://b']).emotes).toEqual({
      urls: ['https://a', 'https://b'],
      weight: 4,
    });
    expect(buildBonkSettings(on, null).emotes).toEqual({ urls: [], weight: 4 });
  });

  it('versions the poll and the settings call alike, whatever the emote list', () => {
    const on = input({ bonk: bonkConfig({ emotes: { enabled: true } }) });
    expect(buildBonkSettings(on, ['https://a']).version).toBe(bonkSettingsVersion(on));
    expect(buildBonkSettings(on, ['https://b']).version).toBe(bonkSettingsVersion(on));
  });

  it('changes the version when the settings or calibrations change', () => {
    const base = bonkSettingsVersion(input());
    expect(bonkSettingsVersion(input())).toBe(base);
    expect(bonkSettingsVersion(input({ on: false }))).not.toBe(base);
    expect(bonkSettingsVersion(input({ bonk: bonkConfig({ volume: 61 }) }))).not.toBe(base);
    expect(bonkSettingsVersion(input({ calibrations: [] }))).not.toBe(base);
    expect(
      bonkSettingsVersion(
        input({ calibrations: [{ modelId: MODEL, data: { ...CAL, max: { x: 0.31, y: -1.2 } } }] }),
      ),
    ).not.toBe(base);
    expect(
      bonkSettingsVersion(input({ bonk: bonkConfig({ emotes: { enabled: true } }) })),
    ).not.toBe(base);
  });

  it('changes the version once the cached emote list arrives or changes', () => {
    const on = input({ bonk: bonkConfig({ emotes: { enabled: true } }) });
    const cold = bonkSettingsVersion({ ...on, emoteStamp: bonkEmoteStamp(null) });
    const warm = bonkSettingsVersion({
      ...on,
      emoteStamp: bonkEmoteStamp([{ emotes: [{ url: 'https://a' }] }]),
    });
    const changed = bonkSettingsVersion({
      ...on,
      emoteStamp: bonkEmoteStamp([{ emotes: [{ url: 'https://a' }, { url: 'https://b' }] }]),
    });
    expect(new Set([cold, warm, changed]).size).toBe(3);
    // The settings call stamps the same way, so it agrees with the poll.
    const stamped = { ...on, emoteStamp: bonkEmoteStamp([{ emotes: [{ url: 'https://a' }] }]) };
    expect(buildBonkSettings(stamped, ['https://a']).version).toBe(warm);
  });

  it('ignores the emote stamp while emotes are off', () => {
    expect(bonkSettingsVersion(input({ emoteStamp: 'none' }))).toBe(bonkSettingsVersion(input()));
    expect(bonkSettingsVersion(input({ emoteStamp: '1:abc' }))).toBe(bonkSettingsVersion(input()));
  });

  it('only counts the channel for the version while emotes are on', () => {
    expect(bonkSettingsVersion(input({ channel: 'other' }))).toBe(bonkSettingsVersion(input()));
    const on = bonkConfig({ emotes: { enabled: true } });
    expect(bonkSettingsVersion(input({ bonk: on, channel: 'other' }))).not.toBe(
      bonkSettingsVersion(input({ bonk: on })),
    );
  });
});

describe('bonkHash', () => {
  it('is short, stable and sensitive', () => {
    expect(bonkHash('hello')).toBe(bonkHash('hello'));
    expect(bonkHash('hello')).not.toBe(bonkHash('hellp'));
    expect(bonkHash('')).toMatch(/^[0-9a-z]{1,12}$/);
  });
});

describe('bonkEmoteUrls', () => {
  it('flattens the groups without repeats, up to the limit', () => {
    const groups = [
      { emotes: [{ url: 'https://a' }, { url: 'https://b' }] },
      { emotes: [{ url: 'https://b' }, { url: 'http://insecure' }, { url: 'https://c' }] },
    ];
    expect(bonkEmoteUrls(groups)).toEqual(['https://a', 'https://b', 'https://c']);
    expect(bonkEmoteUrls(groups, 2)).toEqual(['https://a', 'https://b']);
    expect(bonkEmoteUrls([])).toEqual([]);
  });
});

describe('bonkEmoteStamp', () => {
  it('tells nothing cached from an empty list, and follows the urls the overlay gets', () => {
    expect(bonkEmoteStamp(null)).toBe('none');
    expect(bonkEmoteStamp([])).not.toBe('none');
    const groups = [{ emotes: [{ url: 'https://a' }, { url: 'https://b' }] }];
    expect(bonkEmoteStamp(groups)).toBe(bonkEmoteStamp([{ emotes: [...groups[0]!.emotes] }]));
    expect(bonkEmoteStamp(groups)).toMatch(/^2:/);
    expect(bonkEmoteStamp(groups)).not.toBe(bonkEmoteStamp([{ emotes: [{ url: 'https://a' }] }]));
    // An insecure url the overlay never gets doesn't change it.
    expect(
      bonkEmoteStamp([{ emotes: [...groups[0]!.emotes, { url: 'http://insecure' }] }]),
    ).toBe(bonkEmoteStamp(groups));
  });
});

describe('raiderEmoteUrls', () => {
  it('builds Twitch CDN addresses, animated where possible', () => {
    expect(
      raiderEmoteUrls([
        { id: 'emotesv2_abc', format: ['static', 'animated'] },
        { id: '25', format: ['static'] },
        { id: '25' },
        { id: 'bad/id' },
        { id: 7 },
        {},
      ]),
    ).toEqual([
      'https://static-cdn.jtvnw.net/emoticons/v2/emotesv2_abc/animated/dark/2.0',
      'https://static-cdn.jtvnw.net/emoticons/v2/25/static/dark/2.0',
    ]);
  });

  it('stops at the limit', () => {
    const many = Array.from({ length: 80 }, (_, i) => ({ id: String(i) }));
    expect(raiderEmoteUrls(many)).toHaveLength(BONK_MAX_RAIDER_EMOTES);
  });
});

describe('createRaiderEmoteCache', () => {
  it('asks Twitch once per raider while fresh', async () => {
    const fetcher = vi.fn(async () => [{ id: '1' }]);
    const cache = createRaiderEmoteCache(fetcher);
    const [a, b] = await Promise.all([cache.get('123', 0), cache.get('123', 0)]);
    expect(a).toEqual(['https://static-cdn.jtvnw.net/emoticons/v2/1/static/dark/2.0']);
    expect(b).toEqual(a);
    await cache.get('123', BONK_RAIDER_TTL_MS - 1);
    expect(fetcher).toHaveBeenCalledTimes(1);
    await cache.get('123', BONK_RAIDER_TTL_MS);
    expect(fetcher).toHaveBeenCalledTimes(2);
  });

  it('keeps the old list when Twitch fails, and retries a minute later', async () => {
    const fetcher = vi
      .fn<(id: string) => Promise<{ id: string }[] | null>>()
      .mockResolvedValueOnce([{ id: '1' }])
      .mockResolvedValueOnce(null)
      .mockRejectedValueOnce(new Error('down'))
      .mockResolvedValueOnce([{ id: '2' }]);
    const cache = createRaiderEmoteCache(fetcher);
    const first = await cache.get('9', 0);
    expect(await cache.get('9', BONK_RAIDER_TTL_MS)).toEqual(first);
    expect(await cache.get('9', BONK_RAIDER_TTL_MS + BONK_RAIDER_RETRY_MS - 1)).toEqual(first);
    expect(fetcher).toHaveBeenCalledTimes(2);
    expect(await cache.get('9', BONK_RAIDER_TTL_MS + BONK_RAIDER_RETRY_MS)).toEqual(first);
    expect(await cache.get('9', BONK_RAIDER_TTL_MS + 2 * BONK_RAIDER_RETRY_MS)).toEqual([
      'https://static-cdn.jtvnw.net/emoticons/v2/2/static/dark/2.0',
    ]);
  });

  it('never asks about an id that is not a Twitch user id', async () => {
    const fetcher = vi.fn(async () => [{ id: '1' }]);
    const cache = createRaiderEmoteCache(fetcher);
    expect(await cache.get('abc')).toEqual([]);
    expect(fetcher).not.toHaveBeenCalled();
  });
});

describe('bonkTestThrow', () => {
  const bonk = bonkConfig({ barrageCommand: { count: 7 }, bits: { perItem: 100, max: 30 } });

  it('knows the tests', () => {
    expect(isBonkTest('raid')).toBe(true);
    expect(isBonkTest('nuke')).toBe(false);
    expect(isBonkTest(undefined)).toBe(false);
  });

  it('throws one item', () => {
    expect(bonkTestThrow('single', bonk, null)).toEqual({
      type: 'bonk',
      kind: 'single',
      count: 1,
      source: 'test',
      by: 'Dashboard test',
    });
  });

  it('throws a barrage of the !barrage size', () => {
    expect(bonkTestThrow('barrage', bonk, null)).toMatchObject({ kind: 'barrage', count: 7 });
  });

  it('throws bit gems', () => {
    expect(bonkTestThrow('bits', bonk, null)).toMatchObject({
      kind: 'barrage',
      count: 3,
      gems: [1000, 100, 100],
    });
    const one = bonkTestThrow('bits', bonkConfig({ bits: { max: 1 } }), null);
    expect(one).toMatchObject({ kind: 'single', count: 1, gems: [1000] });
  });

  it('throws the channel’s own emotes for a raid when its id is known', () => {
    expect(bonkTestThrow('raid', bonk, '12345')).toMatchObject({
      kind: 'barrage',
      count: BONK_TEST_RAIDERS,
      raiderId: '12345',
    });
    const plain = bonkTestThrow('raid', bonk, null);
    expect(plain).toMatchObject({ kind: 'barrage', count: 7 });
    expect(plain.raiderId).toBeUndefined();
    expect(bonkTestThrow('raid', bonk, 'not-an-id').raiderId).toBeUndefined();
  });
});

describe('bonkCalibrationProblem', () => {
  const status = { at: 0, ...report } as NonNullable<Parameters<typeof bonkCalibrationProblem>[0]>;

  it('is fine with a connected overlay and a model', () => {
    expect(bonkCalibrationProblem(status)).toBeNull();
  });

  it('explains what is missing', () => {
    expect(bonkCalibrationProblem(null)).toMatch(/Open the Bonk overlay/);
    expect(bonkCalibrationProblem({ ...status, vts: 'authorizing' })).toMatch(/Allow/);
    expect(bonkCalibrationProblem({ ...status, vts: 'denied' })).toMatch(/denied/);
    expect(bonkCalibrationProblem({ ...status, vts: 'offline' })).toMatch(/API/);
    expect(bonkCalibrationProblem({ ...status, model: null })).toMatch(/Load a model/);
  });
});
