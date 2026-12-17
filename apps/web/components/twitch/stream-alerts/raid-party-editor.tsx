'use client';

import { useState } from 'react';
import { ArrowDown, ArrowUp, Trash2 } from 'lucide-react';
import {
  RAID_PARTY,
  RAID_PARTY_ALERT_MODES,
  RAID_PARTY_ITEM_ANIMATIONS,
  RAID_PARTY_ITEM_LAYERS,
  RAID_PARTY_TRACK_PICKS,
  STREAM_ALERT_MESSAGE_MAX,
  STREAM_ALERT_TITLE_MAX,
  STREAM_ALERT_VARS_BY_KIND,
  type RaidPartyAlertMode,
  type RaidPartyConfig,
  type RaidPartyItem,
  type RaidPartyItemAnimation,
  type RaidPartyItemLayer,
  type RaidPartyTrack,
  type RaidPartyTrackPick,
} from '@refx/shared';
import { Card } from '../../ui/glass-card';
import { Field } from '../../ui/form';
import { buttonClass } from '../../ui/button';
import { MediaUploadField } from '../../ui/media-upload-field';
import { ToggleRow, newId } from '../ui';
import {
  AnimationFields,
  ColorField,
  FormSection,
  NumberBox,
  PositionFields,
  SelectBox,
  SwitchRow,
  TemplateField,
  TextStyleFields,
} from './design-fields';
import { LightsEditor } from './lights-editor';
import { PartyPreview, type PartyTarget } from './preview-canvas';
import { PartyButtons } from './test-buttons';
import { blankPartyItem, blankTrack, moveAlert, partySummary } from './stream-alerts-form';

/**
 * The Raid Party tab: when it plays, its music, its pictures, its text and
 * the raider's picture, the lights, a live preview and the party buttons.
 */

const ALERT_MODE_LABELS: Record<RaidPartyAlertMode, string> = {
  wait: 'Wait until the party ends',
  show: 'Show them on top of the party',
};

const PICK_LABELS: Record<RaidPartyTrackPick, string> = {
  first: 'The first song',
  random: 'A random song',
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
    <div className="flex flex-col gap-3 rounded-lg border border-[var(--color-line)] bg-[var(--color-surface-sunken)] p-3">
      <div className="flex items-center justify-between gap-2">
        <span className="text-sm font-medium text-[var(--color-fg)]">Song {index + 1}</span>
        <div className="flex gap-1">
          <button
            type="button"
            disabled={index === 0}
            onClick={() => onMove(-1)}
            className={buttonClass('ghost', 'sm')}
            aria-label={`Move song ${index + 1} up`}
          >
            <ArrowUp className="h-4 w-4" aria-hidden />
          </button>
          <button
            type="button"
            disabled={index === count - 1}
            onClick={() => onMove(1)}
            className={buttonClass('ghost', 'sm')}
            aria-label={`Move song ${index + 1} down`}
          >
            <ArrowDown className="h-4 w-4" aria-hidden />
          </button>
          <button
            type="button"
            onClick={onRemove}
            className="rounded-md p-1.5 text-[var(--color-fg-subtle)] hover:text-[var(--color-danger)]"
            aria-label={`Remove song ${index + 1}`}
          >
            <Trash2 className="h-4 w-4" aria-hidden />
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
      <div className="grid gap-3 sm:grid-cols-3">
        <Field label="Volume (%)">
          <NumberBox
            value={track.volume}
            min={0}
            max={100}
            onChange={(volume) => onChange({ volume })}
          />
        </Field>
        <Field label="Start at (seconds)" hint="Skip a slow intro.">
          <NumberBox
            value={track.startAt}
            min={0}
            max={RAID_PARTY.startAtMax}
            onChange={(startAt) => onChange({ startAt })}
          />
        </Field>
        <div className="flex flex-col justify-end">
          <SwitchRow title="Loop" checked={track.loop} onChange={(loop) => onChange({ loop })} />
        </div>
      </div>
    </div>
  );
}

function ItemRow({
  guildId,
  item,
  index,
  selected,
  onSelect,
  onChange,
  onRemove,
}: {
  guildId: string;
  item: RaidPartyItem;
  index: number;
  selected: boolean;
  onSelect: () => void;
  onChange: (change: Partial<RaidPartyItem>) => void;
  onRemove: () => void;
}) {
  return (
    <div
      className={`flex flex-col gap-3 rounded-lg border bg-[var(--color-surface-sunken)] p-3 ${
        selected ? 'border-[var(--color-accent-line)]' : 'border-[var(--color-line)]'
      }`}
      onFocusCapture={onSelect}
    >
      <div className="flex items-center justify-between gap-2">
        <button
          type="button"
          onClick={onSelect}
          className="text-sm font-medium text-[var(--color-fg)]"
        >
          Picture {index + 1}
        </button>
        <button
          type="button"
          onClick={onRemove}
          className="rounded-md p-1.5 text-[var(--color-fg-subtle)] hover:text-[var(--color-danger)]"
          aria-label={`Remove picture ${index + 1}`}
        >
          <Trash2 className="h-4 w-4" aria-hidden />
        </button>
      </div>
      <MediaUploadField
        guildId={guildId}
        kind="visual"
        value={item.url || null}
        onChange={(url) => onChange({ url: url ?? '' })}
        emptyText="Nothing uploaded. Upload a picture, or remove this row."
      />
      <div className="grid gap-3 sm:grid-cols-3">
        <Field label="Moves">
          <SelectBox
            value={item.animation}
            options={RAID_PARTY_ITEM_ANIMATIONS}
            labels={ITEM_ANIMATION_LABELS}
            onChange={(animation) => onChange({ animation })}
          />
        </Field>
        <Field label="Speed" hint="1 (slow) to 10.">
          <NumberBox
            value={item.speed}
            min={1}
            max={10}
            onChange={(speed) => onChange({ speed })}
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
        <Field label="Width (%)">
          <NumberBox
            value={item.width}
            min={2}
            max={100}
            step={0.1}
            onChange={(width) => onChange({ width })}
          />
        </Field>
        <Field label="Opacity (%)">
          <NumberBox
            value={item.opacity}
            min={0}
            max={100}
            onChange={(opacity) => onChange({ opacity })}
          />
        </Field>
        <Field label="Delay (ms)" hint="Wait before it appears.">
          <NumberBox
            value={item.delayMs}
            min={0}
            max={10_000}
            step={100}
            onChange={(delayMs) => onChange({ delayMs })}
          />
        </Field>
      </div>
    </div>
  );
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

  return (
    <div className="flex flex-col gap-4">
      <Card className="flex flex-col gap-4 p-5">
        <ToggleRow
          title="Raid party"
          description={
            party.enabled
              ? partySummary(party)
              : 'When someone raids, play music, pictures and on-screen lights.'
          }
          checked={party.enabled}
          onChange={(enabled) => set({ enabled })}
        />
        <div className="grid gap-3 sm:grid-cols-2 lg:grid-cols-4">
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
          <Field
            label="Party length (seconds)"
            hint={`${RAID_PARTY.secondsMin} to ${RAID_PARTY.secondsMax}.`}
          >
            <NumberBox
              value={party.durationSeconds}
              min={RAID_PARTY.secondsMin}
              max={RAID_PARTY.secondsMax}
              onChange={(durationSeconds) => set({ durationSeconds })}
            />
          </Field>
          <Field label="Alerts during the party">
            <SelectBox
              value={party.alertsDuringParty}
              options={RAID_PARTY_ALERT_MODES}
              labels={ALERT_MODE_LABELS}
              onChange={(alertsDuringParty) => set({ alertsDuringParty })}
            />
          </Field>
        </div>
        <div className="grid gap-2 sm:grid-cols-2">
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
      </Card>

      <Card className="flex flex-col gap-4 p-5">
        <div className="grid gap-4 xl:grid-cols-[minmax(0,1fr)_minmax(0,1.1fr)]">
          <div className="flex min-w-0 flex-col gap-5">
            <FormSection
              title="Music"
              hint={`Up to ${RAID_PARTY.tracksMax} songs, each up to 10 MB. Use music you have the rights to stream.`}
            >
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
              {!tracksFull && (
                <div className="flex flex-col gap-1.5 rounded-lg border border-dashed border-[var(--color-line-strong)] p-3">
                  <span className="text-sm text-[var(--color-fg)]">Add a song</span>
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
              {party.music.tracks.length > 1 && (
                <Field label="Which song plays">
                  <SelectBox
                    value={party.music.pick}
                    options={RAID_PARTY_TRACK_PICKS}
                    labels={PICK_LABELS}
                    onChange={(pick) => setMusic({ pick })}
                  />
                </Field>
              )}
              <div className="grid gap-3 sm:grid-cols-2">
                <Field label="Fade in (ms)">
                  <NumberBox
                    value={party.music.fadeInMs}
                    min={0}
                    max={RAID_PARTY.fadeMsMax}
                    step={100}
                    onChange={(fadeInMs) => setMusic({ fadeInMs })}
                  />
                </Field>
                <Field label="Fade out (ms)">
                  <NumberBox
                    value={party.music.fadeOutMs}
                    min={0}
                    max={RAID_PARTY.fadeMsMax}
                    step={100}
                    onChange={(fadeOutMs) => setMusic({ fadeOutMs })}
                  />
                </Field>
              </div>
            </FormSection>

            <FormSection
              title="Pictures and GIFs"
              hint={`Up to ${RAID_PARTY.itemsMax}. Drag them in the preview to place them.`}
            >
              {party.items.map((item, index) => (
                <ItemRow
                  key={item.id}
                  guildId={guildId}
                  item={item}
                  index={index}
                  selected={selected === item.id}
                  onSelect={() => setSelected(item.id)}
                  onChange={(change) => setItem(item.id, change)}
                  onRemove={() =>
                    onChange((prev) => ({
                      ...prev,
                      items: prev.items.filter((entry) => entry.id !== item.id),
                    }))
                  }
                />
              ))}
              {!itemsFull && (
                <div className="flex flex-col gap-1.5 rounded-lg border border-dashed border-[var(--color-line-strong)] p-3">
                  <span className="text-sm text-[var(--color-fg)]">Add a picture or GIF</span>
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
            </FormSection>

            <FormSection title="Text and the raider’s picture">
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
              <div className="grid gap-2 sm:grid-cols-2">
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
              </div>
              <TextStyleFields value={party.text} onChange={(change) => setText(change)} />
              <PositionFields
                value={party.text.position}
                onChange={(change) => setText({ position: { ...party.text.position, ...change } })}
              />
              <AnimationFields
                value={party.text.animation}
                onChange={(change) =>
                  setText({ animation: { ...party.text.animation, ...change } })
                }
              />
            </FormSection>

            <FormSection title="Lights" hint="Drawn on your stream, not your room lights.">
              <LightsEditor lights={party.lights} onChange={(lights) => set({ lights })} />
            </FormSection>
          </div>

          <div className="flex min-w-0 flex-col gap-4 xl:sticky xl:top-4 xl:self-start">
            <PartyPreview
              party={party}
              masterVolume={masterVolume}
              selected={selected}
              onSelect={setSelected}
              onTextPosition={(change) =>
                onChange((prev) => ({
                  ...prev,
                  text: { ...prev.text, position: { ...prev.text.position, ...change } },
                }))
              }
              onItemPosition={(id, change) => setItem(id, change)}
            />
            <PartyButtons
              guildId={guildId}
              party={party}
              partyRunning={partyRunning}
              onChanged={onStatus}
            />
          </div>
        </div>
      </Card>
    </div>
  );
}
