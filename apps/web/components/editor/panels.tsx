'use client';

import type { CSSProperties, ReactNode } from 'react';
import {
  Crosshair,
  EllipsisVertical,
  Download,
  FilePlus2,
  FolderPlus,
  Vibrate,
  Plus,
  ZoomIn,
  type LucideIcon,
} from 'lucide-react';
import { BrandIcon } from '../pond/brand-icon';
import { ACCEPT, pickFiles } from '../../lib/editor/handles';
import type { Kind } from '../../lib/editor/model';
import { setShape } from '../../lib/editor/ops';
import { Files, Projects, Room } from './files';
import { SAMPLE_LAYOUTS, SAMPLE_VODS, type SampleLayout } from './sample';
import type { EditorTabId } from './tabs';
import { useEditor } from './use-editor';

/** What each tab's panel holds. What isn't built yet shows examples, switched off. */

function SoonButton({
  icon: Icon,
  children,
  go,
  says,
}: {
  icon?: LucideIcon;
  children: ReactNode;
  go?: boolean;
  /** Says so on the button, where nothing around it does. */
  says?: boolean;
}) {
  return (
    <button type="button" className={`n-btn n-btn-sm ${go ? 'n-btn-go' : ''}`} disabled>
      {Icon && <Icon aria-hidden className="i" size={16} />}
      {says ? (
        <span className="ed-says">
          {children}
          <small>(coming soon)</small>
        </span>
      ) : (
        <>
          {children}
          <span className="sr">, coming soon</span>
        </>
      )}
    </button>
  );
}

function More({ name }: { name: string }) {
  return (
    <button
      type="button"
      className="n-btn n-btn-ghost n-btn-sm n-btn-icon ed-more"
      disabled
      title="More: coming soon"
      aria-label={`More for ${name}, coming soon`}
    >
      <EllipsisVertical aria-hidden className="i" size={17} />
    </button>
  );
}

function ImportButton({ kind, children }: { kind: Kind; children: ReactNode }) {
  const { session } = useEditor();
  return (
    <button
      type="button"
      className="n-btn n-btn-sm"
      onClick={() =>
        void pickFiles(ACCEPT[kind]).then((files) =>
          // A video is there to be edited; sounds and stickers are kept for when they're needed.
          session.import(files, kind === 'video' ? { line: null, at: null } : null),
        )
      }
    >
      <Plus aria-hidden className="i" size={16} />
      {children}
    </button>
  );
}

const EXAMPLES: readonly EditorTabId[] = ['vfx', 'captions', 'quality', 'export'];

/** The part of a panel that stays put over the scrolling part. */
export function PanelTop({ id }: { id: EditorTabId }) {
  return (
    <>
      {EXAMPLES.includes(id) && <Soon />}
      {id === 'videos' && (
        <div className="ed-row">
          <ImportButton kind="video">Import a video</ImportButton>
        </div>
      )}
      {(id === 'elements' || id === 'audios') && (
        <div className="ed-row">
          <ImportButton kind={id === 'elements' ? 'image' : 'audio'}>Import</ImportButton>
          <SoonButton says icon={FolderPlus}>
            Create collection
          </SoonButton>
        </div>
      )}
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

function Videos() {
  const { session } = useEditor();
  return (
    <>
      <Section title="My videos">
        <Files kind="video" none="Videos you import show up here." />
        <Room />
      </Section>
      <Section title="My projects" hint="Every change is saved by itself.">
        <button type="button" className="n-btn n-btn-sm" onClick={() => void session.fresh()}>
          <FilePlus2 aria-hidden className="i" size={16} />
          New project
        </button>
        <Projects />
      </Section>
      <Section title="My Twitch VODs">
        <Soon />
        <button type="button" className="n-btn n-btn-sm" disabled>
          <BrandIcon n="twitch" size={15} />
          Connect Twitch
          <span className="sr">, coming soon</span>
        </button>
        <ul className="ed-list">
          {SAMPLE_VODS.map((vod, i) => (
            <li key={vod.title}>
              <span className="ed-thumb" data-tint={i % 4}>
                <small className="num">{vod.length}</small>
              </span>
              <span className="ed-about">
                <b>{vod.title}</b>
                <small>{vod.when}</small>
              </span>
            </li>
          ))}
        </ul>
      </Section>
    </>
  );
}

function LayoutPicture({ layout }: { layout: SampleLayout }) {
  return (
    <span className="ed-lay" data-wide={layout.wide ? '' : undefined}>
      {layout.areas.map((area, i) => (
        <span
          key={i}
          data-of={area.of}
          data-round={area.round ? '' : undefined}
          style={{
            left: `${area.x}%`,
            top: `${area.y}%`,
            width: `${area.w}%`,
            height: `${area.h}%`,
          }}
        />
      ))}
    </span>
  );
}

/** The one part of Layout that works already: which way up the video is. */
function Shape() {
  const { session, state } = useEditor();
  const doc = state.history.now;
  return (
    <fieldset className="ed-choices ed-live">
      <legend>Video shape</legend>
      <div>
        {(['tall', 'wide'] as const).map((shape) => (
          <button
            key={shape}
            type="button"
            className="n-pick"
            aria-pressed={doc.shape === shape}
            onClick={() => session.apply(setShape(doc, shape))}
          >
            {shape === 'tall' ? 'Vertical 9:16' : 'Horizontal 16:9'}
          </button>
        ))}
      </div>
    </fieldset>
  );
}

function Layouts() {
  const grid = (wide: boolean) => (
    <ul className="ed-grid" data-wide={wide ? '' : undefined}>
      {SAMPLE_LAYOUTS.filter((layout) => Boolean(layout.wide) === wide).map((layout) => (
        <li key={layout.name}>
          <LayoutPicture layout={layout} />
          <span>{layout.name}</span>
        </li>
      ))}
    </ul>
  );
  return (
    <>
      <Shape />
      <Soon />
      <p className="ed-key">
        <span data-of="cam" /> Facecam <span data-of="game" /> Gameplay
      </p>
      <Section title="Vertical">{grid(false)}</Section>
      <Section title="Horizontal">{grid(true)}</Section>
      <Section title="My layouts" hint="New projects start with the default one.">
        <SoonButton icon={Plus}>Create a layout</SoonButton>
        <div className="ed-mine">
          <LayoutPicture layout={SAMPLE_LAYOUTS[2]!} />
          <span className="ed-about">
            <b>My usual clip</b>
            <span className="ed-default">
              <button
                type="button"
                role="switch"
                aria-checked
                aria-label="Use My usual clip as default, coming soon"
                className="n-switch"
                disabled
              />
              Use as default
            </span>
          </span>
          <More name="My usual clip" />
        </div>
      </Section>
    </>
  );
}

function Elements() {
  return <Files kind="image" none="Stickers and pictures you import show up here." />;
}

function Audios() {
  return <Files kind="audio" none="Sounds and music you import show up here." />;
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

function Quality() {
  return (
    <>
      <Choices label="Resolution" options={['720p', '1080p', '1440p', '4K']} on="1080p" />
      <Choices label="Frame rate" options={['30 fps', '60 fps']} on="60 fps" />
      <p className="n-hint">
        1080p at 60 fps suits TikTok and YouTube. Going higher than your original video makes a
        bigger file, but doesn’t add detail.
      </p>
    </>
  );
}

function Export() {
  return (
    <>
      <dl className="ed-facts">
        <div>
          <dt>Length</dt>
          <dd>0:34</dd>
        </div>
        <div>
          <dt>Size</dt>
          <dd>About 60 MB</dd>
        </div>
        <div>
          <dt>Resolution</dt>
          <dd>1080 × 1920</dd>
        </div>
        <div>
          <dt>Frame rate</dt>
          <dd>60 fps</dd>
        </div>
      </dl>
      <SoonButton go icon={Download}>
        Export video
      </SoonButton>
      <p className="n-hint">The finished MP4 downloads to this computer.</p>
    </>
  );
}

export function PanelContent({ id }: { id: EditorTabId }) {
  switch (id) {
    case 'videos':
      return <Videos />;
    case 'layout':
      return <Layouts />;
    case 'elements':
      return <Elements />;
    case 'audios':
      return <Audios />;
    case 'vfx':
      return <Vfx />;
    case 'captions':
      return <CaptionsPanel />;
    case 'quality':
      return <Quality />;
    case 'export':
      return <Export />;
    default:
      return null;
  }
}
