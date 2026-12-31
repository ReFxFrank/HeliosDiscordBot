'use client';

import type { CSSProperties, ReactNode } from 'react';
import { Crosshair, FolderPlus, Vibrate, Plus, ZoomIn, type LucideIcon } from 'lucide-react';
import { ACCEPT, pickFiles } from '../../lib/editor/handles';
import { ExportPanel, QualityPanel } from './export-panel';
import { LayoutContent, LayoutTop } from './layouts';
import { ShelfContent, ShelfTop } from './shelf';
import type { EditorTabId } from './tabs';
import { useEditor } from './use-editor';
import { Videos } from './videos';

/** What each tab's panel holds. What isn't built yet shows examples, switched off. */

function SoonButton({
  icon: Icon,
  children,
  go,
}: {
  icon?: LucideIcon;
  children: ReactNode;
  go?: boolean;
}) {
  return (
    <button type="button" className={`n-btn n-btn-sm ${go ? 'n-btn-go' : ''}`} disabled>
      {Icon && <Icon aria-hidden className="i" size={16} />}
      {children}
      <span className="sr">, coming soon</span>
    </button>
  );
}

function ImportVideo() {
  const { session } = useEditor();
  return (
    <button
      type="button"
      className="n-btn n-btn-sm"
      onClick={() =>
        void pickFiles(ACCEPT.video).then((files) =>
          session.import(files, { line: null, at: null }),
        )
      }
    >
      <Plus aria-hidden className="i" size={16} />
      Import a video
    </button>
  );
}

const EXAMPLES: readonly EditorTabId[] = ['vfx', 'captions'];

/** The part of a panel that stays put over the scrolling part. */
export function PanelTop({ id }: { id: EditorTabId }) {
  return (
    <>
      {EXAMPLES.includes(id) && <Soon />}
      {id === 'videos' && (
        <div className="ed-row">
          <ImportVideo />
        </div>
      )}
      {id === 'layout' && <LayoutTop />}
      {(id === 'elements' || id === 'audios') && <ShelfTop tab={id} />}
      {id === 'vfx' && (
        <div className="ed-row">
          <SoonButton icon={FolderPlus}>Create collection</SoonButton>
        </div>
      )}
    </>
  );
}

function Soon() {
  return (
    <p className="ed-soon">
      <span className="n-badge">Coming soon</span>
      These are examples.
    </p>
  );
}

function Section({ title, hint, children }: { title: string; hint?: string; children: ReactNode }) {
  return (
    <section className="ed-sec">
      <h3>{title}</h3>
      {hint && <p className="n-hint">{hint}</p>}
      {children}
    </section>
  );
}

function Slider({ label, value, shown }: { label: string; value: number; shown: string }) {
  return (
    <label className="ed-slide">
      <span>
        {label} <b className="num">{shown}</b>
      </span>
      <input
        type="range"
        className="n-range"
        defaultValue={value}
        disabled
        style={{ '--v': `${value}%` } as CSSProperties}
      />
    </label>
  );
}

function Choices({ label, options, on }: { label: string; options: string[]; on: string }) {
  return (
    <fieldset className="ed-choices" disabled>
      <legend>{label}</legend>
      <div>
        {options.map((option) => (
          <button key={option} type="button" className="n-pick" aria-pressed={option === on}>
            {option}
          </button>
        ))}
      </div>
    </fieldset>
  );
}

const EFFECTS: { name: string; about: string; icon: LucideIcon }[] = [
  { name: 'Zoom in', about: 'Moves slowly closer to the middle.', icon: ZoomIn },
  { name: 'Zoom to', about: 'Zooms to a spot you pick on the preview.', icon: Crosshair },
  { name: 'Shake', about: 'Rattles the picture for a jump scare.', icon: Vibrate },
];

function Vfx() {
  return (
    <>
      <Section title="Effects">
        <ul className="ed-list ed-list-tight">
          {EFFECTS.map(({ name, about, icon: Icon }) => (
            <li key={name}>
              <span className="n-icon">
                <Icon aria-hidden className="i" size={18} />
              </span>
              <span className="ed-about">
                <b>{name}</b>
                <small>{about}</small>
              </span>
            </li>
          ))}
        </ul>
      </Section>
      <Section title="Selected effect: Zoom to">
        <Slider label="Strength" value={40} shown="40%" />
        <Slider label="Length" value={55} shown="3.5 s" />
        <SoonButton icon={Crosshair}>Aim it again</SoonButton>
      </Section>
    </>
  );
}

function CaptionsPanel() {
  return (
    <>
      <SoonButton go>Make captions from the video</SoonButton>
      <Section title="Style">
        <Choices
          label="Saved styles"
          options={['Big and bold', 'Soft', 'Spooky']}
          on="Big and bold"
        />
        <Choices label="Font" options={['Fredoka', 'Nunito', 'Geist']} on="Fredoka" />
        <fieldset className="ed-choices" disabled>
          <legend>Color and weight</legend>
          <div>
            <button type="button" className="n-pick">
              <span className="ed-swatch" style={{ background: '#fff' }} /> Text
            </button>
            <button type="button" className="n-pick">
              <span className="ed-swatch" style={{ background: '#000' }} /> Outline
            </button>
            <button type="button" className="n-pick" aria-pressed>
              <b>Bold</b>
            </button>
            <button type="button" className="n-pick" aria-pressed={false}>
              <i>Italic</i>
            </button>
          </div>
        </fieldset>
        <Slider label="Size" value={60} shown="92" />
        <Slider label="Outline" value={45} shown="9" />
        <Slider label="Letter spacing" value={10} shown="1" />
        <Choices label="Position" options={['Top', 'Middle', 'Bottom']} on="Bottom" />
        <SoonButton icon={Plus}>Save this style</SoonButton>
      </Section>
      <Section title="Words" hint="Fix anything it misheard.">
        <ul className="ed-says">
          {[
            ['0:00', 'chat, what was that'],
            ['0:03', 'did you hear it too?'],
            ['0:13', 'NOPE nope nope'],
            ['0:22', 'I live here now'],
          ].map(([when, words]) => (
            <li key={when}>
              <span className="num">{when}</span>
              {words}
            </li>
          ))}
        </ul>
      </Section>
    </>
  );
}

export function PanelContent({ id }: { id: EditorTabId }) {
  switch (id) {
    case 'videos':
      return <Videos />;
    case 'layout':
      return <LayoutContent />;
    case 'elements':
    case 'audios':
      return <ShelfContent tab={id} />;
    case 'vfx':
      return <Vfx />;
    case 'captions':
      return <CaptionsPanel />;
    case 'quality':
      return <QualityPanel />;
    case 'export':
      return <ExportPanel />;
    default:
      return null;
  }
}
