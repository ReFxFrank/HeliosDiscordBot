'use client';

import { useRef, useState } from 'react';
import { PanelLeftClose, PanelLeftOpen, Redo2, Undo2, X } from 'lucide-react';
import { ControlRow } from './control-row';
import { PanelContent, PanelTop } from './panels';
import { Stage } from './stage';
import { EDITOR_TABS, panelOf, pressTab, type EditorTabId } from './tabs';
import { Timeline } from './timeline';
import './editor.css';

/**
 * The video editor's screen: the tab list, the open tab's panel, and beside
 * them the preview over its controls and the timeline. It fills the window and
 * only the panel's contents scroll (editor.css also folds the dashboard's own
 * sidebar and top bar away around it).
 *
 * Phase 1: the content is made up, and whatever doesn't work yet is disabled
 * and says so.
 */
export function VideoEditor({
  wide = false,
  start = null,
}: {
  wide?: boolean;
  start?: EditorTabId | null;
}) {
  const [open, setOpen] = useState<EditorTabId | null>(start);
  const [menu, setMenu] = useState(false);
  const tabs = useRef<HTMLElement>(null);
  const panel = panelOf(open);

  const close = () => {
    if (!open) return;
    setOpen(null);
    tabs.current
      ?.querySelector<HTMLElement>(`[data-tab="${open}"]`)
      ?.focus({ preventScroll: true });
  };

  return (
    <div
      className="pg-editor"
      data-menu={menu ? 'open' : 'shut'}
      data-panel={panel ? '' : undefined}
      data-full={open === 'editor' ? '' : undefined}
    >
      <header className="ed-top">
        <button
          type="button"
          className="n-btn n-btn-ghost n-btn-sm"
          aria-expanded={menu}
          onClick={() => setMenu(!menu)}
        >
          {menu ? (
            <PanelLeftClose aria-hidden className="i" size={18} />
          ) : (
            <PanelLeftOpen aria-hidden className="i" size={18} />
          )}
          {menu ? 'Hide dashboard menu' : 'Dashboard menu'}
        </button>
        <h1 className="cut">Swamp house jump scare</h1>
        <span className="n-badge">Example</span>
        <span className="ed-note">Grey buttons are coming soon</span>
        <button
          type="button"
          className="n-btn n-btn-ghost n-btn-sm n-btn-icon"
          disabled
          aria-label="Undo, coming soon"
          title="Undo: coming soon"
        >
          <Undo2 aria-hidden className="i" size={18} />
        </button>
        <button
          type="button"
          className="n-btn n-btn-ghost n-btn-sm n-btn-icon"
          disabled
          aria-label="Redo, coming soon"
          title="Redo: coming soon"
        >
          <Redo2 aria-hidden className="i" size={18} />
        </button>
      </header>

      <nav className="ed-tabs" aria-label="Editor tabs" ref={tabs}>
        {EDITOR_TABS.map((tab) => {
          const Icon = tab.icon;
          const on = tab.id === open;
          return (
            <button
              key={tab.id}
              type="button"
              className="ed-tab"
              data-tab={tab.id}
              data-on={on ? '' : undefined}
              aria-pressed={tab.full ? on : undefined}
              aria-expanded={tab.full ? undefined : on}
              aria-controls={on && !tab.full ? 'ed-panel' : undefined}
              onClick={() => setOpen(pressTab(open, tab.id))}
            >
              <Icon aria-hidden className="i" size={21} />
              {tab.label}
            </button>
          );
        })}
      </nav>

      {panel && (
        <section
          id="ed-panel"
          className="ed-panel"
          aria-labelledby="ed-panel-title"
          onKeyDown={(event) => {
            if (event.key !== 'Escape') return;
            event.stopPropagation();
            close();
          }}
        >
          <header className="ed-panel-top">
            <div className="ed-panel-name">
              <h2 id="ed-panel-title">{panel.label}</h2>
              <button
                type="button"
                className="n-btn n-btn-ghost n-btn-sm n-btn-icon"
                aria-label={`Close ${panel.label}`}
                title="Close"
                onClick={close}
              >
                <X aria-hidden className="i" size={18} />
              </button>
            </div>
            <PanelTop key={panel.id} id={panel.id} />
          </header>
          {/* The only part that scrolls. A new tab starts at its top. */}
          <div
            className="ed-scroll"
            key={panel.id}
            tabIndex={0}
            role="region"
            aria-label={`${panel.label} contents`}
          >
            <PanelContent id={panel.id} />
          </div>
        </section>
      )}

      <div className="ed-work">
        <Stage wide={wide} />
        <ControlRow />
        <Timeline />
      </div>

      <p className="ed-small">
        The video editor needs a wider window. Open it on a computer, or make this window bigger.
      </p>
    </div>
  );
}
