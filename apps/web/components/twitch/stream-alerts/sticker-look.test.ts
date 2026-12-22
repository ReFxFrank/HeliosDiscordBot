import { describe, expect, it } from 'vitest';
import { twitchChatConfigSchema } from '@refx/shared';
import { partyStickerLook, stickerLook } from './sticker-look';
import { partyWearsStickers, wearsStickers } from './stickers';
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
