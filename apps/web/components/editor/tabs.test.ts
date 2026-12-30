import { describe, expect, it } from 'vitest';
import { EDITOR_TABS, panelOf, pressTab } from './tabs';

describe('the editor’s tabs', () => {
  it('are in the order she asked for', () => {
    expect(EDITOR_TABS.map((tab) => tab.label)).toEqual([
      'Videos',
      'Layout',
      'Elements',
      'Audios',
      'VFX',
      'Captions',
      'Quality',
      'Editor',
      'Export',
    ]);
  });

  it('open, switch, and close when pressed again', () => {
    expect(pressTab(null, 'layout')).toBe('layout');
    expect(pressTab('layout', 'captions')).toBe('captions');
    expect(pressTab('captions', 'captions')).toBeNull();
  });

  it('show a panel for every tab but Editor', () => {
    for (const tab of EDITOR_TABS) {
      expect(panelOf(tab.id)?.id ?? null).toBe(tab.id === 'editor' ? null : tab.id);
    }
    expect(panelOf(null)).toBeNull();
  });
});
