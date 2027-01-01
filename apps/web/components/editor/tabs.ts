import {
  AudioLines,
  Captions,
  Clapperboard,
  Eraser,
  LayoutPanelTop,
  Maximize,
  Move,
  SlidersHorizontal,
  Sticker,
  Upload,
  WandSparkles,
  type LucideIcon,
} from 'lucide-react';

export type EditorTabId =
  | ToolId
  | 'videos'
  | 'layout'
  | 'elements'
  | 'audios'
  | 'vfx'
  | 'captions'
  | 'quality'
  | 'editor'
  | 'export';

export interface EditorTab {
  id: EditorTabId;
  label: string;
  icon: LucideIcon;
  /** Opens no panel: it gives the preview all the room instead. */
  full?: boolean;
}

/** The list on the left, in this order. */
export const EDITOR_TABS: readonly EditorTab[] = [
  { id: 'videos', label: 'Videos', icon: Clapperboard },
  { id: 'layout', label: 'Layout', icon: LayoutPanelTop },
  { id: 'elements', label: 'Elements', icon: Sticker },
  { id: 'audios', label: 'Audios', icon: AudioLines },
  { id: 'vfx', label: 'VFX', icon: WandSparkles },
  { id: 'captions', label: 'Captions', icon: Captions },
  { id: 'quality', label: 'Quality', icon: SlidersHorizontal },
  { id: 'editor', label: 'Editor', icon: Maximize, full: true },
  { id: 'export', label: 'Export', icon: Upload },
];

/** What the bar over the preview opens, in the place of a tab. */
export type ToolId = 'edit' | 'back' | 'position';
export const TOOLS: readonly EditorTab[] = [
  { id: 'edit', label: 'Edit', icon: SlidersHorizontal },
  { id: 'back', label: 'Remove background', icon: Eraser },
  { id: 'position', label: 'Position', icon: Move },
];

/** Pressing the open tab closes it; pressing another one switches to it. */
export const pressTab = (open: EditorTabId | null, pressed: EditorTabId): EditorTabId | null =>
  open === pressed ? null : pressed;

/** The tab whose panel is showing, if any. */
export const panelOf = (open: EditorTabId | null): EditorTab | null =>
  [...EDITOR_TABS, ...TOOLS].find((tab) => tab.id === open && !tab.full) ?? null;
