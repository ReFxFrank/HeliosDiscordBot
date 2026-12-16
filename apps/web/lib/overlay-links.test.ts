import { describe, expect, it } from 'vitest';
import { OVERLAY_LINK_PURPOSES } from '@refx/database';
import { OVERLAY_LINK_PAGES, overlayResetConfirmText } from './overlay-links';

describe('overlay link resets', () => {
  it('has a dashboard page for every resettable link', () => {
    for (const purpose of OVERLAY_LINK_PURPOSES) expect(OVERLAY_LINK_PAGES[purpose]).toBeTruthy();
  });
  it('warns that the old link stops working', () => {
    for (const purpose of OVERLAY_LINK_PURPOSES) {
      expect(overlayResetConfirmText(purpose)).toMatch(/stops? working/);
    }
    expect(overlayResetConfirmText('counters')).toContain('Every counter’s OBS link');
  });
});
