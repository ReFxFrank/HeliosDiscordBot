'use client';

import { useRef, useState, useTransition } from 'react';
import { DoorOpen } from 'lucide-react';
import {
  BRAND,
  WELCOME_THUMBNAILS,
  welcomeConfigSchema,
  type WelcomeConfig,
  type WelcomeThumbnail,
} from '@refx/shared';
import type { ChannelOption, RoleOption } from '../lib/discord-guild';
import { saveWelcomeConfig } from '../lib/config-actions';
import { ChannelSelect } from './ui/entity-select';
import { Switch } from './ui/switch';
import { Art } from './pond/art';
import { DcChannel, DcEmbed, DcMessage, DcText, Tabs, type Fills } from './discord/dc';
import { Field, SaveBar, inputClass, type SaveStatus } from './ui/form';
import { useUnsaved } from './ui/unsaved';
import { MessageComposer, WELCOME_PLACEHOLDERS } from './ui/message-composer';
import { ImageUrlField } from './ui/image-url-field';
import {
  EmbedBuilder,
  draftToSpec,
  specToDraft,
  type EmbedDraft,
  type EmbedVariable,
} from './ui/embed-builder';

const EMBED_VARIABLES: EmbedVariable[] = WELCOME_PLACEHOLDERS.map((p) => ({
  token: p.token,
  desc: p.label,
}));

const THUMBNAIL_LABELS: Record<WelcomeThumbnail, string> = {
  server: 'Server icon',
  user: "Member's avatar",
  custom: 'Custom image (embed thumbnail URL)',
  none: 'No thumbnail',
};

function ToggleRow({
  title,
  description,
  checked,
  onChange,
}: {
  title: string;
  description: string;
  checked: boolean;
  onChange: (next: boolean) => void;
}) {
  return (
    <div className="dx-toggle">
      <div>
        <p>{title}</p>
        <p className="dx-hint">{description}</p>
      </div>
      <Switch checked={checked} onChange={onChange} label={title} />
    </div>
  );
}

type Tab = 'welcome' | 'dm' | 'leave' | 'boost';

const PAD_SPOTS = [
  { left: '12%', bottom: 6 },
  { left: '37%', bottom: 22 },
  { left: '63%', bottom: 4 },
  { left: '88%', bottom: 18 },
];

/** A newcomer hops over the pads; pressing again shows the greeting arriving again. */
function Crossing({ onArrive }: { onArrive: () => void }) {
  const guest = useRef<HTMLSpanElement>(null);
  function play(): void {
    onArrive();
    if (window.matchMedia('(prefers-reduced-motion: reduce)').matches) return;
    const frames: Keyframe[] = [];
    PAD_SPOTS.forEach((spot, i) => {
      const prev = PAD_SPOTS[i - 1];
      if (prev) {
        frames.push({
          left: `${(parseFloat(prev.left) + parseFloat(spot.left)) / 2}%`,
          bottom: `${Math.max(prev.bottom, spot.bottom) + 66}px`,
        });
      }
      frames.push({ left: spot.left, bottom: `${spot.bottom + 28}px` });
    });
    guest.current?.animate(frames, { duration: 1100, easing: 'ease-in-out' });
  }
  return (
    <section className="n-card dx-cross" aria-label="Try it">
      <div className="dx-pads" aria-hidden="true">
        {PAD_SPOTS.map((spot) => (
          <span key={spot.left} style={spot}>
            <Art n="pad" />
          </span>
        ))}
        <span
          ref={guest}
          className="dx-guest"
          style={{ left: PAD_SPOTS[3]?.left, bottom: (PAD_SPOTS[3]?.bottom ?? 0) + 28 }}
        >
          <Art n="frog" />
        </span>
      </div>
      <button type="button" className="n-btn n-btn-go" onClick={play}>
        <DoorOpen aria-hidden className="i" size={18} />
        Let someone in
      </button>
    </section>
  );
}

export function WelcomeForm({
  guildId,
  initial,
  roles: _roles,
  channels,
  serverName = BRAND.community,
}: {
  guildId: string;
  serverName?: string;
  initial: WelcomeConfig;
  roles: RoleOption[];
  channels: ChannelOption[];
}) {
  const [config, setConfig] = useState<WelcomeConfig>(initial);
  // The embed is edited as a plain-string draft so half-typed URLs/colours never
  // trip validation mid-edit; it becomes an EmbedSpec at save time.
  const [embedDraft, setEmbedDraft] = useState<EmbedDraft>(() => specToDraft(initial.embed));
  const [unsaved, markSaved] = useUnsaved({ config, embedDraft });
  const [status, setStatus] = useState<SaveStatus>('idle');
  const [error, setError] = useState<string | null>(null);
  const [pending, startTransition] = useTransition();
  const [tab, setTab] = useState<Tab>('welcome');
  const [arrivals, setArrivals] = useState(0);

  function update<K extends keyof WelcomeConfig>(key: K, value: WelcomeConfig[K]): void {
    setConfig((prev) => ({ ...prev, [key]: value }));
    setStatus('idle');
    setError(null);
  }

  function updateEmbed(draft: EmbedDraft): void {
    setEmbedDraft(draft);
    setStatus('idle');
    setError(null);
  }

  function fail(message: string): void {
    setError(message);
    setStatus('error');
  }

  function save(): void {
    const embed = draftToSpec(embedDraft);
    if (config.channelId && config.embedEnabled && !embed && !config.message.trim()) {
      fail(
        'The welcome embed is empty. Add some content, or turn the embed off and write a message.',
      );
      return;
    }
    if (config.channelId && !config.embedEnabled && !config.message.trim()) {
      fail('Write a welcome message, or turn on the embed.');
      return;
    }
    if (config.thumbnail === 'custom' && config.embedEnabled && !embed?.thumbnailUrl) {
      fail('Custom thumbnail is selected: set a thumbnail URL in the embed editor.');
      return;
    }

    // Validate against the same schema the server action uses, so the user
    // sees *what* is wrong instead of a bare "Could not save".
    const parsed = welcomeConfigSchema.safeParse({
      ...config,
      embed: embed ?? {},
      // Empty string → null (schema is url|null).
      cardBackground: config.cardBackground?.trim() ? config.cardBackground.trim() : null,
      bannerUrl: config.bannerUrl?.trim() ? config.bannerUrl.trim() : null,
    });
    if (!parsed.success) {
      const issue = parsed.error.issues[0];
      fail(issue ? `${issue.path.join('.') || 'config'}: ${issue.message}` : 'Invalid settings.');
      return;
    }

    startTransition(async () => {
      const result = await saveWelcomeConfig(guildId, parsed.data);
      if (result.ok) {
        markSaved({ config: parsed.data, embedDraft });
        // Unless something changed while it saved: that isn't saved yet.
        setConfig((now) => (now === config ? parsed.data : now));
      } else setError(result.error ?? null);
      setStatus(result.ok ? 'saved' : 'error');
    });
  }

  // The same sample newcomer the message editors have always used.
  const fills: Fills = Object.fromEntries(
    WELCOME_PLACEHOLDERS.map((p) => [p.token, p.token === '{server}' ? serverName : p.sample]),
  );
  const channelName = (id: string | null): string =>
    channels.find((c) => c.id === id)?.name ?? 'no channel picked';

  const spec = config.embedEnabled ? draftToSpec(embedDraft) : undefined;
  const thumb =
    config.thumbnail === 'custom' && spec?.thumbnailUrl ? (
      <img className="dx-thumb" src={spec.thumbnailUrl} alt="" />
    ) : config.thumbnail === 'server' ? (
      <span className="dx-thumb" title="Server icon">
        {serverName.slice(0, 1)}
      </span>
    ) : config.thumbnail === 'user' ? (
      <span className="dx-thumb" title="Member's avatar">
        N
      </span>
    ) : null;
  const card = config.cardEnabled ? (
    <div
      className="dx-card"
      role="img"
      aria-label="Welcome card with the member's avatar, name and number"
    >
      {config.cardBackground?.trim() && <img src={config.cardBackground.trim()} alt="" />}
      <span className="dx-card-ava" style={{ borderColor: BRAND.colorHex }}>
        N
      </span>
      <span style={{ top: '65%', fontSize: '3.9cqw', fontWeight: 700 }}>WELCOME</span>
      <span style={{ top: '79%', fontSize: '2.9cqw', fontWeight: 700, color: BRAND.colorHex }}>
        NewMember
      </span>
      <span style={{ top: '91%', fontSize: '2.1cqw', color: '#c2cde0' }}>
        Member #{fills['{memberCount}']}
      </span>
    </div>
  ) : null;
  const banner = config.bannerUrl?.trim();
  const plain = (text: string, empty: string) => (
    <DcMessage>
      {text.trim() ? <DcText text={text} fills={fills} /> : <p className="dx-empty">{empty}</p>}
    </DcMessage>
  );

  const preview =
    tab === 'welcome' ? (
      <DcChannel name={channelName(config.channelId)} note={serverName}>
        <div className="dx-pop" key={arrivals}>
          <DcMessage>
            {config.message.trim() && <DcText text={config.message} fills={fills} />}
            {banner && (
              <div
                className="dc-embed"
                style={{ ['--c' as string]: spec?.color ?? BRAND.colorHex }}
              >
                <img className="dx-image" src={banner} alt="Your banner" />
              </div>
            )}
            {spec ? <DcEmbed spec={spec} fills={fills} thumbnail={thumb} image={card} /> : card}
            {!config.message.trim() && !banner && !spec && !card && (
              <p className="dx-empty">Your message will appear here.</p>
            )}
          </DcMessage>
        </div>
      </DcChannel>
    ) : tab === 'dm' ? (
      <DcChannel name={BRAND.name} dm note="In their DMs">
        {config.dmEnabled ? (
          plain(config.dmMessage, 'Write the message they get.')
        ) : (
          <p className="dx-empty">Nothing is sent. Direct messages are off.</p>
        )}
      </DcChannel>
    ) : tab === 'leave' ? (
      <DcChannel name={channelName(config.leaveChannelId)} note={serverName}>
        {plain(config.leaveMessage, 'No message, so nothing is posted.')}
      </DcChannel>
    ) : (
      <DcChannel name={channelName(config.boostChannelId)} note={serverName}>
        {plain(config.boostMessage, 'No message, so nothing is posted.')}
      </DcChannel>
    );

  const channelField = (
    label: string,
    hint: string,
    key: 'channelId' | 'leaveChannelId' | 'boostChannelId',
  ) => (
    <Field label={label} hint={hint}>
      <ChannelSelect
        channels={channels}
        only="text"
        placeholder="None"
        selected={config[key] ? [config[key]] : []}
        onChange={(ids) => update(key, ids[0] ?? null)}
      />
    </Field>
  );
  const composer = (key: 'dmMessage' | 'leaveMessage' | 'boostMessage') => (
    <MessageComposer
      value={config[key]}
      onChange={(v) => update(key, v)}
      placeholders={WELCOME_PLACEHOLDERS}
      rows={5}
      preview={false}
    />
  );

  return (
    <div className="dx-page">
      <Tabs
        label="Messages"
        value={tab}
        onChange={setTab}
        tabs={[
          { id: 'welcome', name: 'Welcome', badge: config.channelId ? undefined : 'Off' },
          { id: 'dm', name: 'Direct message', badge: config.dmEnabled ? undefined : 'Off' },
          { id: 'leave', name: 'Leave', badge: config.leaveChannelId ? undefined : 'Off' },
          { id: 'boost', name: 'Boost thanks', badge: config.boostChannelId ? undefined : 'Off' },
        ]}
      />
      {tab === 'welcome' && <Crossing onArrive={() => setArrivals((n) => n + 1)} />}

      <div className="dx-split" role="tabpanel">
        <div className="dx-col">
          <section className="n-card dx-form" aria-label="Message settings">
            {tab === 'welcome' && (
              <>
                {channelField('Welcome channel', 'Blank disables the join message.', 'channelId')}
                <ToggleRow
                  title="Send as an embed"
                  description="A card with a title, colour and pictures, with optional text above it."
                  checked={config.embedEnabled}
                  onChange={(next) => update('embedEnabled', next)}
                />
                {config.embedEnabled ? (
                  <>
                    <div className="dx-noprev">
                      <EmbedBuilder
                        guildId={guildId}
                        value={embedDraft}
                        onChange={updateEmbed}
                        variables={EMBED_VARIABLES}
                        content={config.message}
                        onContentChange={(v) => update('message', v)}
                        contentPlaceholder="Optional, e.g. {user}. Mentions only ping from the message text."
                      />
                    </div>
                    <Field
                      label="Thumbnail"
                      hint="The small image in the embed's corner. Custom uses the thumbnail URL set above."
                    >
                      <select
                        className={inputClass}
                        value={config.thumbnail}
                        onChange={(e) => update('thumbnail', e.target.value as WelcomeThumbnail)}
                      >
                        {WELCOME_THUMBNAILS.map((key) => (
                          <option key={key} value={key}>
                            {THUMBNAIL_LABELS[key]}
                          </option>
                        ))}
                      </select>
                    </Field>
                  </>
                ) : (
                  <Field label="Message" hint="Click a chip to insert a variable.">
                    <MessageComposer
                      value={config.message}
                      onChange={(v) => update('message', v)}
                      placeholders={WELCOME_PLACEHOLDERS}
                      rows={5}
                      preview={false}
                    />
                  </Field>
                )}
                <Field
                  label="Banner"
                  hint="Optional. A picture shown at the top of every welcome. Wide images (about 3:1, e.g. 1200×400) look best. PNG, JPEG, GIF or WebP up to 8 MB."
                >
                  <ImageUrlField
                    guildId={guildId}
                    value={config.bannerUrl ?? ''}
                    onChange={(url) => update('bannerUrl', url || null)}
                    placeholder="Paste an image link, or upload one"
                    previewClassName="h-20 max-w-80"
                  />
                </Field>
              </>
            )}
            {tab === 'dm' && (
              <>
                <ToggleRow
                  title="DM new members"
                  description="Send a private welcome on join."
                  checked={config.dmEnabled}
                  onChange={(next) => update('dmEnabled', next)}
                />
                {config.dmEnabled && <Field label="DM message">{composer('dmMessage')}</Field>}
              </>
            )}
            {tab === 'leave' && (
              <>
                {channelField(
                  'Leave channel',
                  'Blank disables the leave message.',
                  'leaveChannelId',
                )}
                <Field label="Message">{composer('leaveMessage')}</Field>
              </>
            )}
            {tab === 'boost' && (
              <>
                {channelField('Boost channel', 'Blank disables boost thanks.', 'boostChannelId')}
                <Field label="Message">{composer('boostMessage')}</Field>
              </>
            )}
          </section>
        </div>
        <div className="dx-col dx-stick">{preview}</div>
      </div>

      {tab === 'welcome' && (
        <section className="n-card" aria-label="The welcome card">
          <div className="dx-head">
            <div>
              <h2 className="n-h2">The welcome card</h2>
              <p>A picture made fresh for each person, with their avatar, name and number.</p>
            </div>
            <Switch
              checked={config.cardEnabled}
              onChange={(next) => update('cardEnabled', next)}
              label="Enable welcome card"
            />
          </div>
          {config.cardEnabled && (
            <div className="dx-form dx-split">
              {card}
              <Field
                label="Background image"
                hint="Optional. Upload a picture or paste a link. 1024 by 320 fits exactly; blank uses the plain card."
              >
                <ImageUrlField
                  guildId={guildId}
                  value={config.cardBackground ?? ''}
                  onChange={(url) => update('cardBackground', url || null)}
                  previewClassName="h-16 max-w-80"
                />
              </Field>
            </div>
          )}
        </section>
      )}

      <div className="flex flex-col gap-2">
        {error && (
          <p role="alert" className="text-sm text-[var(--color-danger)]">
            {error}
          </p>
        )}
        <SaveBar pending={pending} status={status} unsaved={unsaved} onSave={save} />
      </div>
    </div>
  );
}
