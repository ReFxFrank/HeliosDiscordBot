import type { CSSProperties, ReactNode } from 'react';
import {
  Crosshair,
  EllipsisVertical,
  Download,
  FolderPlus,
  Vibrate,
  Play,
  Plus,
  ZoomIn,
  type LucideIcon,
} from 'lucide-react';
import { Art } from '../pond/art';
import { BrandIcon } from '../pond/brand-icon';
import {
  SAMPLE_AUDIOS,
  SAMPLE_COLLECTIONS,
  SAMPLE_ELEMENTS,
  SAMPLE_LAYOUTS,
  SAMPLE_PROJECTS,
  SAMPLE_VODS,
  type SampleLayout,
} from './sample';
import type { EditorTabId } from './tabs';

/** What each tab's panel holds. Phase 1: examples, with every control switched off. */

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

/** The part of a panel that stays put over the scrolling part. */
export function PanelTop({ id }: { id: EditorTabId }) {
  const saved = id === 'layout' || id === 'elements' || id === 'audios' || id === 'vfx';
  return (
    <>
      <p className="ed-soon">
        <span className="n-badge">Coming soon</span>
        These are examples.
      </p>
      {id === 'videos' && (
        <div className="ed-row">
          <button type="button" className="n-btn n-btn-sm" disabled>
            <BrandIcon n="twitch" size={15} />
            Connect Twitch
            <span className="sr">, coming soon</span>
          </button>
          <SoonButton icon={Plus}>Import a video</SoonButton>
        </div>
      )}
      {saved && (
        <div className="ed-row">
          <SoonButton icon={FolderPlus}>Create collection</SoonButton>
          {id === 'layout' && <SoonButton icon={Plus}>Create a layout</SoonButton>}
          {(id === 'elements' || id === 'audios') && <SoonButton icon={Plus}>Import</SoonButton>}
        </div>
      )}
    </>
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

function Collections({ all, list }: { all: number; list: { name: string; count: number }[] }) {
  return (
    <ul className="ed-chips" aria-label="Collections">
      {[{ name: 'All', count: all }, ...list].map((item, i) => (
        <li key={item.name}>
          <button
            type="button"
            disabled
            data-on={i === 0 ? '' : undefined}
            title={`${item.name}: coming soon`}
          >
            {item.name} <span>{item.count}</span>
            <span className="sr">, coming soon</span>
          </button>
        </li>
      ))}
    </ul>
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
  return (
    <>
      <Section title="My Twitch VODs" hint="Newest first">
        <ul className="ed-list">
          {SAMPLE_VODS.map((vod, i) => (
            <li key={vod.title}>
              <span className="ed-thumb" data-tint={i % 4}>
                <small className="num">{vod.length}</small>
              </span>
              <span className="ed-about">
                <b>{vod.title}</b>
                <small>
                  {vod.when}
                  {vod.edited && <span className="n-badge">Edited</span>}
                </small>
              </span>
            </li>
          ))}
        </ul>
      </Section>
      <Section title="Previously edited">
        <ul className="ed-list">
          {SAMPLE_PROJECTS.map((project, i) => (
            <li key={project.title}>
              <span className="ed-thumb ed-thumb-tall" data-tint={(i + 1) % 4} />
              <span className="ed-about">
                <b>{project.title}</b>
                <small>
                  {project.when}
                  {project.exported && <span className="n-badge">Exported</span>}
                </small>
              </span>
              <More name={project.title} />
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
      <p className="ed-key">
        <span data-of="cam" /> Facecam <span data-of="game" /> Gameplay
      </p>
      <Section title="Vertical">{grid(false)}</Section>
      <Section title="Horizontal">{grid(true)}</Section>
      <Section title="My layouts" hint="New projects start with the default one.">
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
  return (
    <>
      <Collections all={43} list={SAMPLE_COLLECTIONS} />
      <ul className="ed-grid ed-grid-art">
        {SAMPLE_ELEMENTS.map((item) => (
          <li key={item.name}>
            <span className="ed-art">
              <Art n={item.art} still h={54} />
              <More name={item.name} />
            </span>
            <span className="cut">{item.name}</span>
          </li>
        ))}
      </ul>
    </>
  );
}

function Audios() {
  return (
    <>
      <Collections
        all={9}
        list={[
          { name: 'Transitions', count: 3 },
          { name: 'Funny', count: 4 },
          { name: 'Music', count: 1 },
        ]}
      />
      <ul className="ed-list ed-list-tight">
        {SAMPLE_AUDIOS.map((audio) => (
          <li key={audio.name}>
            <button
              type="button"
              className="n-btn n-btn-sm n-btn-icon"
              disabled
              title="Listen: coming soon"
              aria-label={`Listen to ${audio.name}, coming soon`}
            >
              <Play aria-hidden className="i" size={16} />
            </button>
            <span className="ed-about">
              <b>{audio.name}</b>
              <small className="num">{audio.length}</small>
            </span>
            <More name={audio.name} />
          </li>
        ))}
      </ul>
    </>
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
