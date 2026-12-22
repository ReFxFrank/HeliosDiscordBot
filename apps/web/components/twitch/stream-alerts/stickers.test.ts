import { describe, expect, it } from 'vitest';
import { streamAlertDesignSchema } from '@refx/shared';
import { stillAsMade, wearsStickers } from './stickers';
import { blankAlert } from './stream-alerts-form';

describe('stillAsMade', () => {
  const made = blankAlert('event', 'aaaaaaaa').design;

  it('knows an alert nobody has restyled, whatever its words', () => {
    expect(stillAsMade(made)).toBe(true);
    expect(stillAsMade(streamAlertDesignSchema.parse({}))).toBe(true);
    expect(stillAsMade({ ...made, text: { ...made.text, title: 'Hello!' } })).toBe(true);
  });

  it('is over once the alert is styled, so "None" shows nothing extra', () => {
    const moved = { ...made, position: { ...made.position, y: 60 } };
    expect(wearsStickers(moved)).toBe(true);
    expect(stillAsMade(moved)).toBe(false);
    expect(stillAsMade({ ...made, extras: { ...made.extras, effect: 'glow' } })).toBe(false);
    expect(stillAsMade({ ...made, backdrop: { ...made.backdrop, color: '#331144' } })).toBe(false);
  });
});
