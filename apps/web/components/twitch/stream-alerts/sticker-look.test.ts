import { describe, expect, it } from 'vitest';
import { twitchChatConfigSchema } from '@refx/shared';
import { partyStickerLook, stickerLook } from './sticker-look';
import { frogsStayAway, partyFrogs, partyWearsStickers, wearsStickers } from './stickers';
import { blankAlert, presetDesign } from './stream-alerts-form';

describe('back to the sticker look', () => {
  it('brings the stickers back and leaves everything else as it was', () => {
    const { design } = blankAlert('event', 'a1');
    const changed = {
      ...design,
      layout: 'text-only' as const,
      backdrop: { style: 'pill' as const, color: '#112233', opacity: 40, radius: 8 },
      text: {
        ...design.text,
        title: 'Hello',
        size: 80,
        align: 'left' as const,
        uppercase: true,
        color: '#FF0000',
        highlight: '#00FF00',
        outline: 'thick' as const,
        outlineColor: '#0000FF',
        shadow: false,
      },
    };
    expect(wearsStickers(changed)).toBe(false);
    const back = stickerLook(changed);
    expect(wearsStickers(back)).toBe(true);
    expect(back).toEqual({
      ...changed,
      backdrop: { ...design.backdrop, radius: 8 },
      text: { ...design.text, title: 'Hello', size: 80, align: 'left', uppercase: true },
    });
  });

  it('works from every starting look', () => {
    for (const id of ['big-gif', 'lower-third', 'confetti-blast', 'arcade'] as const)
      expect(wearsStickers(stickerLook(presetDesign(id)))).toBe(true);
  });

  it('does the same for the raid party', () => {
    const party = twitchChatConfigSchema.parse({}).streamAlerts.raidParty;
    expect(partyWearsStickers(party)).toBe(true);
    const text = { ...party.text, color: '#FF0000', avatarRing: '#123456', shadow: false };
    expect(partyWearsStickers({ ...party, text })).toBe(false);
    expect({ ...text, ...partyStickerLook }).toEqual(party.text);
  });
});

describe('the raid party’s frogs', () => {
  const party = twitchChatConfigSchema.parse({}).streamAlerts.raidParty;

  it('brings the raider and one per viewer, up to what the party allows', () => {
    expect([0, 1, 2, 42].map((viewers) => partyFrogs(party, viewers))).toEqual([1, 2, 3, 3]);
    expect(partyFrogs({ ...party, frogs: 7 }, 42)).toBe(7);
    expect(partyFrogs({ ...party, frogs: 7 }, 3)).toBe(4);
    expect(partyFrogs({ ...party, frogs: 0 }, 42)).toBe(0);
    // The number box is empty for a moment while someone types.
    expect(partyFrogs({ ...party, frogs: Number.NaN }, 42)).toBe(0);
  });

  it('stays away for pictures, own colours, and words along the bottom', () => {
    const item = { id: 'a', url: '/x.png' } as (typeof party.items)[number];
    const low = { ...party.text, position: { ...party.text.position, y: 80 } };
    expect(frogsStayAway(party)).toBeNull();
    expect(frogsStayAway({ ...party, items: [item] })).toBe('pictures');
    expect(frogsStayAway({ ...party, text: { ...party.text, color: '#FF0000' } })).toBe('colours');
    expect(frogsStayAway({ ...party, text: low })).toBe('words');
    expect(partyFrogs({ ...party, text: low }, 42)).toBe(0);
    expect(
      frogsStayAway({ ...party, text: { ...low, title: ' ', subtitle: '', showAvatar: false } }),
    ).toBeNull();
  });
});
