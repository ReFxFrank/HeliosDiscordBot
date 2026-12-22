import type { StreamAlertDesign } from '@refx/shared';
import { presetDesign } from './stream-alerts-form';

/**
 * The way back to an alert's first look. With its first colours (and no
 * picture) an alert is drawn as a cream sticker card; stickers.tsx decides.
 */
const { backdrop, text } = presetDesign('pond-card');
const firstText = {
  color: text.color,
  highlight: text.highlight,
  outline: text.outline,
  outlineColor: text.outlineColor,
  shadow: text.shadow,
};

/** The design with only its colours, outline, shadow and background as they were at first. */
export const stickerLook = (design: StreamAlertDesign): StreamAlertDesign => ({
  ...design,
  backdrop: {
    ...design.backdrop,
    style: backdrop.style,
    color: backdrop.color,
    opacity: backdrop.opacity,
  },
  text: { ...design.text, ...firstText },
});

/** The same for the raid party's words, with their ring. */
export const partyStickerLook = { ...firstText, avatarRing: '#A6F28B' };
