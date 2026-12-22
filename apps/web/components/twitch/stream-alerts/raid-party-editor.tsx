'use client';

import { useRef, useState, type CSSProperties, type ReactNode } from 'react';
import {
  ArrowDown,
  ArrowUp,
  CalendarClock,
  Film,
  Image as ImageIcon,
  Lightbulb,
  Music,
  Trash2,
  Type,
  type LucideIcon,
} from 'lucide-react';
import {
  formatBytes,
  MEDIA_MUSIC_MAX_BYTES,
  RAID_PARTY,
  RAID_PARTY_ALERT_MODES,
  RAID_PARTY_ITEM_ANIMATIONS,
  RAID_PARTY_ITEM_LAYERS,
  RAID_PARTY_TRACK_PICKS,
  STREAM_ALERT_MESSAGE_MAX,
  STREAM_ALERT_TITLE_MAX,
  STREAM_ALERT_VARS_BY_KIND,
  formatStreamAlertNumber,
  isStreamAlertVideo,
  lightPaletteColors,
  type RaidPartyAlertMode,
  type RaidPartyConfig,
  type RaidPartyItem,
  type RaidPartyItemAnimation,
  type RaidPartyItemLayer,
  type RaidPartyTrack,
  type RaidPartyTrackPick,
} from '@refx/shared';
import { Field } from '../../ui/form';
import { MediaUploadField } from '../../ui/media-upload-field';
import { Switch } from '../../ui/switch';
import { newId } from '../ui';
import { AlertText } from './alert-view';
import {
  AnimationFields,
  ColorField,
  DialField,
  MoreFields,
  NumberBox,
  PositionFields,
  SegField,
  SelectBox,
  StickerNote,
  SwitchRow,
  TemplateField,
  TextStyleFields,
} from './design-fields';
import { LightsEditor } from './lights-editor';
import {
  PartyPreview,
  PartyPreviewControls,
  usePartyPreview,
  type PartyPreviewState,
  type PartyTarget,
} from './preview-canvas';
import { partyStickerLook } from './sticker-look';
import { frogsStayAway, partyWearsStickers } from './stickers';
import { PartyStartCard, PartyTestButton } from './test-buttons';
import {
  SAMPLE_NAME,
  SAMPLE_VIEWERS,
  blankPartyItem,
  blankTrack,
  moveAlert,
  partySummary,
} from './stream-alerts-form';

/**
 * The Raid Party tab, one desk: the stage with a row under it for each thing
 * the party does, and beside it the settings of the row that is picked. The
 * stage and its rows stay in sight while the settings scroll.
 */

const ALERT_MODE_LABELS: Record<RaidPartyAlertMode, string> = {
  wait: 'Wait until the party ends',
  show: 'Show them on top of the party',
};

const PICK_LABELS: Record<RaidPartyTrackPick, string> = {
  first: 'The first song',
  random: 'A random one',
};

const LAYER_LABELS: Record<RaidPartyItemLayer, string> = {
  back: 'Behind the lights',
  front: 'In front of the lights',
};

const ITEM_ANIMATION_LABELS: Record<RaidPartyItemAnimation, string> = {
  none: 'Stay still',
  bounce: 'Bounce',
  spin: 'Spin',
  float: 'Float',
  pulse: 'Pulse',
  wiggle: 'Wiggle',
  rain: 'Rain down',
  dvd: 'Bounce round the screen',
  orbit: 'Circle round',
};

function TrackRow({
  guildId,
  track,
  index,
  count,
  onChange,
  onMove,
  onRemove,
}: {
  guildId: string;
  track: RaidPartyTrack;
  index: number;
  count: number;
  onChange: (change: Partial<RaidPartyTrack>) => void;
  onMove: (by: -1 | 1) => void;
  onRemove: () => void;
}) {
  return (
    <div className="n-sunk song">
      <div className="song-h">
        <b>Song {index + 1}</b>
        <div className="who-do">
          <button
            type="button"
            disabled={index === 0}
            onClick={() => onMove(-1)}
            className="n-btn n-btn-ghost n-btn-sm n-btn-icon"
            aria-label={`Move song ${index + 1} up`}
          >
            <ArrowUp className="i" size={16} aria-hidden />
          </button>
          <button
            type="button"
            disabled={index === count - 1}
            onClick={() => onMove(1)}
            className="n-btn n-btn-ghost n-btn-sm n-btn-icon"
            aria-label={`Move song ${index + 1} down`}
          >
            <ArrowDown className="i" size={16} aria-hidden />
          </button>
          <button
            type="button"
            onClick={onRemove}
            className="n-btn n-btn-ghost n-btn-sm n-btn-icon"
            aria-label={`Remove song ${index + 1}`}
          >
            <Trash2 className="i" size={16} aria-hidden />
          </button>
        </div>
      </div>
      <MediaUploadField
        guildId={guildId}
        kind="music"
        value={track.url || null}
        onChange={(url) => onChange({ url: url ?? '' })}
        emptyText="No song uploaded. Upload one, or remove this row."
      />
      <DialField
        label="Volume"
        value={track.volume}
        min={0}
        max={100}
        unit="%"
        onChange={(volume) => onChange({ volume })}
      />
      <div className="two">
        <Field label="Start at (seconds)" hint="Skip a slow intro.">
          <NumberBox
            value={track.startAt}
            min={0}
            max={RAID_PARTY.startAtMax}
            onChange={(startAt) => onChange({ startAt })}
          />
        </Field>
        <SwitchRow title="Loop" checked={track.loop} onChange={(loop) => onChange({ loop })} />
      </div>
    </div>
  );
}

/** Everything about one picture. */
function ItemFields({
  guildId,
  item,
  index,
  onChange,
  onRemove,
}: {
  guildId: string;
  item: RaidPartyItem;
  index: number;
  onChange: (change: Partial<RaidPartyItem>) => void;
  onRemove: () => void;
}) {
  return (
    <div className="part part-2">
      <div className="song-h">
        <h3 className="n-h3">Picture {index + 1}</h3>
        <button
          type="button"
          onClick={onRemove}
          className="n-btn n-btn-ghost n-btn-sm"
          aria-label={`Remove picture ${index + 1}`}
        >
          <Trash2 className="i" size={16} aria-hidden />
          Remove
        </button>
      </div>
      <div className="n-sunk file">
        <MediaUploadField
          guildId={guildId}
          kind="visual"
          value={item.url || null}
          onChange={(url) => onChange({ url: url ?? '' })}
          emptyText="Nothing uploaded. Upload a picture, or remove this one."
        />
      </div>
      <div className="two">
        <Field label="Moves">
          <SelectBox
            value={item.animation}
            options={RAID_PARTY_ITEM_ANIMATIONS}
            labels={ITEM_ANIMATION_LABELS}
            onChange={(animation) => onChange({ animation })}
          />
        </Field>
        <Field label="Layer">
          <SelectBox
            value={item.layer}
            options={RAID_PARTY_ITEM_LAYERS}
            labels={LAYER_LABELS}
            onChange={(layer) => onChange({ layer })}
          />
        </Field>
        <DialField
          label="Speed"
          hint="1 is slow, 10 is quick."
          value={item.speed}
          min={1}
          max={10}
          unit="/ 10"
          onChange={(speed) => onChange({ speed })}
        />
        <DialField
          label="Width"
          value={item.width}
          min={2}
          max={100}
          step={0.1}
          unit="%"
          onChange={(width) => onChange({ width })}
        />
        <DialField
          label="Opacity"
          value={item.opacity}
          min={0}
          max={100}
          unit="%"
          onChange={(opacity) => onChange({ opacity })}
        />
        <DialField
          label="Delay"
          hint="Wait before it appears."
          value={item.delayMs}
          min={0}
          max={10_000}
          step={100}
          unit="ms"
          onChange={(delayMs) => onChange({ delayMs })}
        />
      </div>
    </div>
  );
}

// ── What plays when ─────────────────────────────────────────────────────────

type Lane = 'when' | 'music' | 'lights' | 'pictures' | 'words';

/** "0:05". */
const clock = (exact: number) => {
  const seconds = Math.round(exact);
  return `${Math.floor(seconds / 60)}:${String(seconds % 60).padStart(2, '0')}`;
};

/** Under the frogs' slider: who comes, or why nobody does. */
const FROG_HINTS = {
  pictures: 'They stay away while the party has pictures of its own.',
  colours: 'They only come while the words are cream stickers. See Words.',
  words: 'They stay away while the words are in the bottom half of the screen.',
  come: 'The raider, plus one for each viewer who comes along, up to this many. 0 for none.',
} as const;

const plural = (n: number, one: string, many: string) => `${n} ${n === 1 ? one : many}`;

/**
 * The party as rows, start to finish: what sets it off, the song (its sides
 * slope as it fades), the lights in their colours, the pictures where they
 * appear, and the words. The marker runs along while the preview plays.
 */
function PartyLanes({
  party,
  preview,
  lane,
  onLane,
}: {
  party: RaidPartyConfig;
  preview: PartyPreviewState;
  lane: Lane;
  onLane: (lane: Lane) => void;
}) {
  const seconds = Number.isFinite(party.durationSeconds)
    ? Math.min(RAID_PARTY.secondsMax, Math.max(RAID_PARTY.secondsMin, party.durationSeconds))
    : RAID_PARTY.secondsDefault;
  // Until the song ends: nobody knows how long that is, so the ruler has no numbers.
  const open = party.endWithTrack && party.music.tracks.length > 0;
  const at = (ms: number) => Math.min(100, Math.max(0, (ms / (seconds * 1000)) * 100));
  const tracks = party.music.tracks;
  const fadeIn = at(party.music.fadeInMs);
  const fadeOut = 100 - at(party.music.fadeOutMs);
  const colors = lightPaletteColors(party.lights.palette);
  const lit = party.lights.effects.length;
  const words = party.text.title.trim() || party.text.subtitle.trim();

  const playSeconds = preview.full ? seconds : 5;
  const running = preview.playing && !(preview.full && open);
  const to = preview.full ? 100 : at(5000);
  const head =
    preview.phase === 'intro'
      ? { from: 0, to: 0, ms: 1 }
      : preview.phase === 'main'
        ? { from: 0, to, ms: playSeconds * 1000 }
        : { from: to, to, ms: 1 };

  const row = (id: Lane, Icon: LucideIcon, name: string, small: string, clip: ReactNode) => (
    <button type="button" className="ln" aria-pressed={lane === id} onClick={() => onLane(id)}>
      <span className="ln-go">
        <Icon className="i" size={18} aria-hidden />
        <span>
          <b>{name}</b>
          <small className="num">{small}</small>
        </span>
      </span>
      <span className="tr" aria-hidden>
        {clip}
      </span>
    </button>
  );
  const nothing = (say: string) => (
    <span className="clip clip-none">
      <span className="cut">{say}</span>
    </span>
  );

  return (
    <div className="lanes" role="group" aria-label="What plays when">
      <div className="rule num" aria-hidden>
        {open ? (
          <>
            <span>0:00</span>
            <span>the song ends</span>
          </>
        ) : (
          [0, 1, 2, 3, 4].map((i) => <span key={i}>{clock((seconds * i) / 4)}</span>)
        )}
      </div>
      {row(
        'when',
        CalendarClock,
        'When',
        party.enabled ? 'On' : 'Off',
        <span className={party.enabled ? 'clip clip-when' : 'clip clip-none'}>
          <span className="cut">
            {party.enabled
              ? party.minViewers > 1
                ? `Raids of ${formatStreamAlertNumber(party.minViewers)} or more`
                : 'Every raid'
              : 'No party when someone raids'}
          </span>
        </span>,
      )}
      {row(
        'music',
        Music,
        'Song',
        tracks.length > 0 ? plural(tracks.length, 'song', 'songs') : 'None',
        tracks.length > 0 ? (
          <span className="clip clip-song">
            <span
              className="swell"
              style={{ clipPath: `polygon(0 100%, ${fadeIn}% 0, ${fadeOut}% 0, 100% 100%)` }}
            />
            <span className="cut">
              {tracks.length === 1
                ? `At ${tracks[0]?.volume ?? 0}%`
                : PICK_LABELS[party.music.pick]}
              {tracks.every((track) => track.loop) && !open ? ', looping' : ''}
            </span>
          </span>
        ) : (
          nothing('No song yet')
        ),
      )}
      {row(
        'lights',
        Lightbulb,
        'Lights',
        lit > 0 ? plural(lit, 'effect', 'effects') : 'None',
        lit > 0 ? (
          <span className="clip clip-lights">
            {Array.from({ length: 18 }, (_, i) => (
              <i key={i} style={{ background: colors[i % colors.length] }} />
            ))}
          </span>
        ) : (
          nothing('No lights')
        ),
      )}
      {row(
        'pictures',
        ImageIcon,
        'Pictures',
        party.items.length > 0 ? plural(party.items.length, 'picture', 'pictures') : 'None',
        party.items.length > 0 ? (
          <span className="clip clip-pics">
            {party.items.map((item, index) => (
              <span
                key={item.id}
                className="thumb"
                style={{ left: `calc(${at(item.delayMs)}% + ${6 + index * 32}px)` }}
              >
                <Thumb item={item} />
              </span>
            ))}
          </span>
        ) : (
          nothing('No pictures yet')
        ),
      )}
      {row(
        'words',
        Type,
        'Words',
        party.text.showAvatar ? 'With picture' : 'Words only',
        words ? (
          <span className="clip clip-words">
            <span className="cut">
              <AlertText
                template={words}
                vars={{ raider: SAMPLE_NAME, name: SAMPLE_NAME, viewers: SAMPLE_VIEWERS }}
                highlight="currentColor"
              />
            </span>
          </span>
        ) : (
          nothing('No words')
        ),
      )}
      {running && (
        <span className="ph" aria-hidden>
          <i
            key={`${preview.play}-${preview.phase}`}
            className="lane-head"
            style={
              {
                '--a': `${head.from}%`,
                '--b': `${head.to}%`,
                '--ms': `${head.ms}ms`,
              } as CSSProperties
            }
          />
        </span>
      )}
    </div>
  );
}

function Thumb({ item }: { item: RaidPartyItem }) {
  if (!item.url) return <ImageIcon className="i" size={16} aria-hidden />;
  if (isStreamAlertVideo(item.url)) return <Film className="i" size={16} aria-hidden />;
  return <img src={item.url} alt="" draggable={false} />;
}

export function RaidPartyEditor({
  guildId,
  party,
  masterVolume,
  partyRunning,
  onChange,
  onStatus,
}: {
  guildId: string;
  party: RaidPartyConfig;
  masterVolume: number;
  partyRunning: boolean;
  onChange: (update: (prev: RaidPartyConfig) => RaidPartyConfig) => void;
  onStatus: () => void;
}) {
  const [selected, setSelected] = useState<PartyTarget | null>('text');
  const [lane, setLane] = useState<Lane>('when');
  const film = useRef<HTMLDivElement>(null);
  const preview = usePartyPreview(party);
  const item = party.items.find((entry) => entry.id === selected) ?? party.items[0] ?? null;
  const set = (change: Partial<RaidPartyConfig>) => onChange((prev) => ({ ...prev, ...change }));
  const setMusic = (change: Partial<RaidPartyConfig['music']>) =>
    onChange((prev) => ({ ...prev, music: { ...prev.music, ...change } }));
  const setText = (change: Partial<RaidPartyConfig['text']>) =>
    onChange((prev) => ({ ...prev, text: { ...prev.text, ...change } }));
  const setTrack = (index: number, change: Partial<RaidPartyTrack>) =>
    onChange((prev) => ({
      ...prev,
      music: {
        ...prev.music,
        tracks: prev.music.tracks.map((track, i) =>
          i === index ? { ...track, ...change } : track,
        ),
      },
    }));
  const setItem = (id: string, change: Partial<RaidPartyItem>) =>
    onChange((prev) => ({
      ...prev,
      items: prev.items.map((item) => (item.id === id ? { ...item, ...change } : item)),
    }));
  const tracksFull = party.music.tracks.length >= RAID_PARTY.tracksMax;
  const itemsFull = party.items.length >= RAID_PARTY.itemsMax;
  const vars = STREAM_ALERT_VARS_BY_KIND.party;
  const stickers = partyWearsStickers(party);

  const when = (
    <>
      <div className="pan-h">
        <span>
          <h2 className="n-h2">When someone raids</h2>
          <p className="n-hint">
            {party.enabled
              ? partySummary(party)
              : 'Turn it on to play music, pictures and on-screen lights.'}
          </p>
        </span>
        <Switch
          checked={party.enabled}
          onChange={(enabled) => set({ enabled })}
          label="Raid party"
        />
      </div>
      <div className="two">
        <Field
          label="Smallest raid (viewers)"
          hint="Smaller raids get the raid alert, if you made one."
        >
          <NumberBox
            value={party.minViewers}
            min={1}
            max={RAID_PARTY.minViewersMax}
            onChange={(minViewers) => set({ minViewers })}
          />
        </Field>
        <Field label="Cooldown (seconds)" hint="No second party this soon after one.">
          <NumberBox
            value={party.cooldownSeconds}
            min={RAID_PARTY.cooldownMin}
            max={RAID_PARTY.cooldownMax}
            onChange={(cooldownSeconds) => set({ cooldownSeconds })}
          />
        </Field>
      </div>
      <DialField
        label="Party length"
        value={party.durationSeconds}
        min={RAID_PARTY.secondsMin}
        max={RAID_PARTY.secondsMax}
        unit="s"
        onChange={(durationSeconds) => set({ durationSeconds })}
      />
      <Field label="Alerts during the party">
        <SelectBox
          value={party.alertsDuringParty}
          options={RAID_PARTY_ALERT_MODES}
          labels={ALERT_MODE_LABELS}
          onChange={(alertsDuringParty) => set({ alertsDuringParty })}
        />
      </Field>
      <div className="rows">
        <SwitchRow
          title="Until the song ends"
          hint={`Plays the song once through instead of the set length (${RAID_PARTY.secondsMax / 60} minutes at most).`}
          checked={party.endWithTrack}
          onChange={(endWithTrack) => set({ endWithTrack })}
        />
        <SwitchRow
          title="Turn the music down for alerts"
          hint="While an alert’s sound plays."
          checked={party.duckMusic}
          onChange={(duckMusic) => set({ duckMusic })}
        />
      </div>
    </>
  );

  const music = (
    <>
      <div className="pan-h">
        <span>
          <h2 className="n-h2">Music</h2>
          <p className="n-hint">
            Up to {RAID_PARTY.tracksMax} songs, each up to {formatBytes(MEDIA_MUSIC_MAX_BYTES)}. Use
            music you have the rights to stream.
          </p>
        </span>
      </div>
      {party.music.tracks.map((track, index) => (
        <TrackRow
          key={index}
          guildId={guildId}
          track={track}
          index={index}
          count={party.music.tracks.length}
          onChange={(change) => setTrack(index, change)}
          onMove={(by) =>
            onChange((prev) => ({
              ...prev,
              music: { ...prev.music, tracks: moveAlert(prev.music.tracks, index, by) },
            }))
          }
          onRemove={() =>
            onChange((prev) => ({
              ...prev,
              music: {
                ...prev.music,
                tracks: prev.music.tracks.filter((_, i) => i !== index),
              },
            }))
          }
        />
      ))}
      {party.music.tracks.length > 1 && (
        <SegField
          label="Which song plays"
          value={party.music.pick}
          options={RAID_PARTY_TRACK_PICKS}
          labels={PICK_LABELS}
          onChange={(pick) => setMusic({ pick })}
        />
      )}
      {!tracksFull && (
        <div className="n-field add-one">
          <span className="n-label">Add a song</span>
          <MediaUploadField
            guildId={guildId}
            kind="music"
            value={null}
            onChange={(url) => {
              if (!url) return;
              onChange((prev) =>
                prev.music.tracks.length >= RAID_PARTY.tracksMax
                  ? prev
                  : {
                      ...prev,
                      music: {
                        ...prev.music,
                        tracks: [...prev.music.tracks, blankTrack(url)],
                      },
                    },
              );
            }}
            emptyText="Upload an MP3, OGG or WAV."
          />
        </div>
      )}
      <div className="two">
        <DialField
          label="Fade in"
          value={party.music.fadeInMs}
          min={0}
          max={RAID_PARTY.fadeMsMax}
          step={100}
          unit="ms"
          onChange={(fadeInMs) => setMusic({ fadeInMs })}
        />
        <DialField
          label="Fade out"
          value={party.music.fadeOutMs}
          min={0}
          max={RAID_PARTY.fadeMsMax}
          step={100}
          unit="ms"
          onChange={(fadeOutMs) => setMusic({ fadeOutMs })}
        />
      </div>
    </>
  );

  const pictures = (
    <>
      <div className="pan-h">
        <span>
          <h2 className="n-h2">Pictures and GIFs</h2>
          <p className="n-hint">
            Up to {RAID_PARTY.itemsMax}. Drag them on the stage to place them.
          </p>
        </span>
      </div>
      {party.items.length > 0 && (
        <div ref={film} className="film" role="group" aria-label="Your pictures">
          {party.items.map((entry, index) => (
            <button
              key={entry.id}
              type="button"
              className="shot"
              aria-pressed={item?.id === entry.id}
              aria-label={`Picture ${index + 1}`}
              onClick={() => setSelected(entry.id)}
            >
              <Thumb item={entry} />
            </button>
          ))}
        </div>
      )}
      {!itemsFull && (
        <div className="n-field add-one">
          <span className="n-label">Add a picture or GIF</span>
          <MediaUploadField
            guildId={guildId}
            kind="visual"
            value={null}
            onChange={(url) => {
              if (!url) return;
              const id = newId('pic');
              onChange((prev) =>
                prev.items.length >= RAID_PARTY.itemsMax
                  ? prev
                  : {
                      ...prev,
                      items: [...prev.items, blankPartyItem(id, url, prev.items.length)],
                    },
              );
              setSelected(id);
            }}
            emptyText="Upload a picture, GIF or WebM."
          />
        </div>
      )}
      {item && (
        <ItemFields
          key={item.id}
          guildId={guildId}
          item={item}
          index={party.items.indexOf(item)}
          onChange={(change) => setItem(item.id, change)}
          onRemove={() => {
            const at = party.items.indexOf(item);
            setSelected((party.items[at + 1] ?? party.items[at - 1])?.id ?? 'text');
            onChange((prev) => ({
              ...prev,
              items: prev.items.filter((entry) => entry.id !== item.id),
            }));
            // The button that was pressed is gone: go to the picture next to it.
            requestAnimationFrame(() =>
              film.current?.querySelector<HTMLElement>('[aria-pressed="true"]')?.focus(),
            );
          }}
        />
      )}
      <DialField
        label="Dancing frogs"
        hint={FROG_HINTS[frogsStayAway(party) ?? 'come']}
        value={party.frogs}
        min={0}
        max={RAID_PARTY.frogsMax}
        unit="max"
        onChange={(frogs) => set({ frogs })}
      />
    </>
  );

  const words = (
    <>
      <div className="pan-h">
        <span>
          <h2 className="n-h2">Words and their picture</h2>
          <p className="n-hint">Drag them on the stage to place them.</p>
        </span>
      </div>
      <TemplateField
        label="Title"
        value={party.text.title}
        max={STREAM_ALERT_TITLE_MAX}
        vars={vars}
        onChange={(title) => setText({ title })}
      />
      <TemplateField
        label="Subtitle"
        value={party.text.subtitle}
        max={STREAM_ALERT_MESSAGE_MAX}
        vars={vars}
        onChange={(subtitle) => setText({ subtitle })}
      />
      <SwitchRow
        title="Show the raider’s picture"
        hint="Their Twitch profile picture."
        checked={party.text.showAvatar}
        onChange={(showAvatar) => setText({ showAvatar })}
      />
      {party.text.showAvatar && (
        <ColorField
          label="Ring colour"
          value={party.text.avatarRing}
          fallback="#A6F28B"
          onChange={(avatarRing) => setText({ avatarRing })}
        />
      )}
      <StickerNote onBack={stickers ? undefined : () => setText(partyStickerLook)}>
        {stickers
          ? 'With their first colours the words are drawn as cream stickers, not in the colours here. Change the ring, or a colour, the outline or the shadow under Font and colours, and they are drawn as you set them.'
          : 'The words are drawn in the colours here, not as cream stickers. Going back changes only their colours, ring, outline and shadow.'}
      </StickerNote>
      <AnimationFields
        value={party.text.animation}
        onChange={(change) => setText({ animation: { ...party.text.animation, ...change } })}
      />
      <MoreFields title="Font and colours">
        <TextStyleFields value={party.text} onChange={(change) => setText(change)} />
      </MoreFields>
      <MoreFields title="Exact place">
        <PositionFields
          value={party.text.position}
          onChange={(change) => setText({ position: { ...party.text.position, ...change } })}
        />
      </MoreFields>
    </>
  );

  const lights = (
    <>
      <div className="pan-h">
        <span>
          <h2 className="n-h2">Lights</h2>
          <p className="n-hint">Drawn on your stream, not your room lights.</p>
        </span>
      </div>
      <LightsEditor lights={party.lights} onChange={(next) => set({ lights: next })} />
    </>
  );

  return (
    <>
      <section className="n-card desk" aria-label="The raid party">
        <div className="desk-l">
          <div className="stick">
            <PartyPreview
              party={party}
              preview={preview}
              masterVolume={masterVolume}
              selected={selected}
              running={partyRunning}
              onSelect={(target) => {
                setSelected(target);
                setLane(target === 'text' ? 'words' : 'pictures');
              }}
              onTextPosition={(change) =>
                onChange((prev) => ({
                  ...prev,
                  text: { ...prev.text, position: { ...prev.text.position, ...change } },
                }))
              }
              onItemPosition={(id, change) => setItem(id, change)}
            />
          </div>
          <PartyPreviewControls party={party} preview={preview}>
            <PartyTestButton guildId={guildId} party={party} onChanged={onStatus} />
          </PartyPreviewControls>
          <PartyLanes party={party} preview={preview} lane={lane} onLane={setLane} />
        </div>
        <div className="desk-r">
          <div key={lane} className="pan" data-in="right">
            {{ when, music, lights, pictures, words }[lane]}
          </div>
        </div>
      </section>
      <PartyStartCard guildId={guildId} partyRunning={partyRunning} onChanged={onStatus} />
    </>
  );
}
