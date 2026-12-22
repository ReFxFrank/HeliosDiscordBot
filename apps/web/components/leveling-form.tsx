'use client';

import { useState, useTransition } from 'react';
import { Plus, Trash2 } from 'lucide-react';
import { BRAND, levelUpAnnounceModes, xpForLevel, type LevelingConfig } from '@refx/shared';
import type { ChannelOption, RoleOption } from '../lib/discord-guild';
import { saveLevelingConfig } from '../lib/config-actions';
import { Switch } from './ui/switch';
import { buttonClass } from './ui/button';
import { Art } from './pond/art';
import { DcChannel, DcMessage, DcText, type Fills } from './discord/dc';
import { Field, SaveBar, inputClass, type SaveStatus } from './ui/form';
import { useUnsaved } from './ui/unsaved';
import { ChannelSelect, RoleSelect } from './ui/entity-select';
import { MessageComposer, LEVEL_PLACEHOLDERS } from './ui/message-composer';

type Reward = LevelingConfig['rewards'][number];

const ANNOUNCE_LABELS: Record<(typeof levelUpAnnounceModes)[number], string> = {
  CURRENT: 'In the channel where they leveled up',
  CHANNEL: 'In a specific channel',
  DM: 'Direct message',
  OFF: "Don't announce",
};

const clampInt = (value: string, min: number, fallback: number): number => {
  const n = Number(value);
  return Number.isNaN(n) ? fallback : Math.max(min, Math.round(n));
};

/** What the projection counts as an ordinary day. Said on the page next to the figure. */
const DAY_MESSAGES = 30;
const DAY_VOICE_MINUTES = 20;
/** Far past anything reachable, and keeps a typo from locking up the page. */
const LEVEL_CAP = 500;

const xpFor = (level: number): number => xpForLevel(Math.min(level, LEVEL_CAP));

function levelAt(xp: number): number {
  let level = 0;
  let total = 0;
  while (level < LEVEL_CAP && total + 5 * level * level + 50 * level + 100 <= xp) {
    total += 5 * level * level + 50 * level + 100;
    level += 1;
  }
  return level;
}

const span = (days: number): string => {
  if (!Number.isFinite(days)) return 'never at these rates';
  if (days <= 1) return 'the first day';
  if (days < 14) return `after ${days} days`;
  if (days < 84) return `after ${Math.round(days / 7)} weeks`;
  if (days < 730) return `after ${Math.round(days / 30)} months`;
  return `after ${Math.round(days / 365)} years`;
};

function Toggle({
  title,
  description,
  checked,
  onChange,
}: {
  title: string;
  description: React.ReactNode;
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

export function LevelingForm({
  guildId,
  initial,
  roles,
  channels,
}: {
  guildId: string;
  initial: LevelingConfig;
  roles: RoleOption[];
  channels: ChannelOption[];
}) {
  const [config, setConfig] = useState<LevelingConfig>(initial);
  const [unsaved, markSaved] = useUnsaved(config);
  const [status, setStatus] = useState<SaveStatus>('idle');
  const [pending, startTransition] = useTransition();
  const [days, setDays] = useState(14);

  function update<K extends keyof LevelingConfig>(key: K, value: LevelingConfig[K]): void {
    setConfig((prev) => ({ ...prev, [key]: value }));
    setStatus('idle');
  }

  function patchReward(index: number, p: Partial<Reward>): void {
    update(
      'rewards',
      config.rewards.map((r, i) => (i === index ? { ...r, ...p } : r)),
    );
  }
  function addReward(): void {
    update('rewards', [...config.rewards, { level: 1, roleId: '' }]);
  }
  function removeReward(index: number): void {
    update(
      'rewards',
      config.rewards.filter((_, i) => i !== index),
    );
  }

  function save(): void {
    startTransition(async () => {
      const payload: LevelingConfig = {
        ...config,
        textXpMax: Math.max(config.textXpMin, config.textXpMax),
        rewards: config.rewards.filter((r) => r.roleId.trim()),
      };
      const result = await saveLevelingConfig(guildId, payload);
      if (result.ok) {
        markSaved(payload);
        // Unless something changed while it saved: that isn't saved yet.
        setConfig((now) => (now === config ? payload : now));
      }
      setStatus(result.ok ? 'saved' : 'error');
    });
  }

  const perDay =
    (DAY_MESSAGES * (config.textXpMin + Math.max(config.textXpMin, config.textXpMax))) / 2 +
    DAY_VOICE_MINUTES * config.voiceXpPerMinute;
  const daysTo = (level: number): number =>
    perDay > 0 ? Math.ceil(xpFor(level) / perDay) : Number.POSITIVE_INFINITY;
  const chatterLevel = levelAt(days * perDay);

  const rewarded = config.rewards.filter((r) => r.roleId).map((r) => Math.min(r.level, LEVEL_CAP));
  const steps = [...new Set([...rewarded, 1, 5, 10, 20, 30])]
    .sort((x, y) => x - y)
    .filter((level, _, all) => all.length <= 8 || rewarded.includes(level) || level === 1);
  const perch = [...steps].reverse().find((level) => level <= chatterLevel);

  const fills: Fills = Object.fromEntries(LEVEL_PLACEHOLDERS.map((p) => [p.token, p.sample]));
  const announceWhere =
    config.announce === 'CHANNEL'
      ? (channels.find((c) => c.id === config.announceChannelId)?.name ?? 'no channel picked')
      : 'wherever they were chatting';

  const rate = (
    label: string,
    key: 'textXpMin' | 'textXpMax' | 'xpCooldownSeconds' | 'voiceXpPerMinute',
    fallback: number,
    hint?: string,
  ) => (
    <Field label={label} hint={hint}>
      <input
        type="number"
        min={0}
        className={inputClass}
        value={config[key]}
        onChange={(e) => update(key, clampInt(e.target.value, 0, fallback))}
      />
    </Field>
  );

  return (
    <div className="dx-page">
      <section className="n-card dx-journey" aria-label="XP rates">
        <div>
          <h2>
            After <em>{days === 1 ? '1 day' : `${days} days`}</em>, an ordinary chatter is{' '}
            <em>level {chatterLevel}</em>.
          </h2>
          <p>
            About {Math.round(perDay).toLocaleString('en-US')} XP a day, counting {DAY_MESSAGES}{' '}
            messages past the cooldown and {DAY_VOICE_MINUTES} minutes in voice.
          </p>
          <input
            type="range"
            className="n-range"
            min={1}
            max={120}
            value={days}
            aria-label="Move through time, in days"
            style={{ ['--v' as string]: `${((days - 1) / 119) * 100}%` }}
            onChange={(e) => setDays(Number(e.target.value))}
          />
          <ol className="dx-ladder">
            {steps.map((level) => {
              const roleId = config.rewards.find((r) => r.level === level && r.roleId)?.roleId;
              return (
                <li key={level} data-reached={level <= chatterLevel}>
                  <span className="dx-perch" aria-hidden="true">
                    <Art n="pad" />
                    {level === perch && <Art n="frog" mood="happy" />}
                  </span>
                  <b>Level {level}</b>
                  <span>{span(daysTo(level))}</span>
                  {roleId && (
                    <span className="n-badge is-good">
                      {roles.find((r) => r.id === roleId)?.name ?? 'Role'}
                    </span>
                  )}
                </li>
              );
            })}
          </ol>
        </div>
        <div className="dx-rates">
          {rate('XP per message (min)', 'textXpMin', 15)}
          {rate('XP per message (max)', 'textXpMax', 25, 'Kept ≥ minimum.')}
          {rate('Message cooldown (seconds)', 'xpCooldownSeconds', 60, 'Gap between awards.')}
          {rate('Voice XP per minute', 'voiceXpPerMinute', 10, '0 turns voice XP off.')}
        </div>
      </section>

      <div className="dx-split">
        <div className="dx-col">
          <section className="n-card" aria-label="Level-up announcements">
            <div className="dx-head">
              <div>
                <h2 className="n-h2">When someone levels up</h2>
                <p>Where and how {BRAND.name} celebrates it.</p>
              </div>
            </div>
            <div className="dx-form">
              <Field label="Announce level-ups">
                <select
                  className={inputClass}
                  value={config.announce}
                  onChange={(e) => update('announce', e.target.value as LevelingConfig['announce'])}
                >
                  {levelUpAnnounceModes.map((mode) => (
                    <option key={mode} value={mode}>
                      {ANNOUNCE_LABELS[mode]}
                    </option>
                  ))}
                </select>
              </Field>
              {config.announce === 'CHANNEL' && (
                <Field label="Announcement channel">
                  <ChannelSelect
                    channels={channels}
                    only="text"
                    placeholder="None"
                    selected={config.announceChannelId ? [config.announceChannelId] : []}
                    onChange={(ids) => update('announceChannelId', ids[0] ?? null)}
                  />
                </Field>
              )}
              {config.announce !== 'OFF' && (
                <>
                  <Field label="Level-up message">
                    <MessageComposer
                      value={config.levelUpMessage}
                      onChange={(v) => update('levelUpMessage', v)}
                      placeholders={LEVEL_PLACEHOLDERS}
                      rows={2}
                      preview={false}
                    />
                  </Field>
                  <DcChannel
                    name={config.announce === 'DM' ? BRAND.name : announceWhere}
                    dm={config.announce === 'DM'}
                  >
                    <DcMessage>
                      <DcText text={config.levelUpMessage} fills={fills} />
                    </DcMessage>
                  </DcChannel>
                </>
              )}
            </div>
          </section>

          <section className="n-card" aria-label="Rank card and leaderboard">
            <div className="dx-form">
              <Toggle
                title="Enable rank cards"
                description="/rank answers with a picture instead of text."
                checked={config.cardEnabled}
                onChange={(next) => update('cardEnabled', next)}
              />
              <Toggle
                title="Public leaderboard"
                description={
                  <>
                    Anyone can view it at{' '}
                    <a
                      href={`/leaderboard/${guildId}`}
                      target="_blank"
                      rel="noopener noreferrer"
                      className="text-[var(--color-accent)] underline"
                    >
                      /leaderboard/{guildId}
                    </a>
                    .
                  </>
                }
                checked={config.publicLeaderboard}
                onChange={(next) => update('publicLeaderboard', next)}
              />
            </div>
          </section>
        </div>

        <div className="dx-col">
          <section className="n-card" aria-label="Level role rewards">
            <div className="dx-head">
              <div>
                <h2 className="n-h2">Role rewards</h2>
                <p>Grant a role when a member reaches a level.</p>
              </div>
              <button type="button" onClick={addReward} className={buttonClass('secondary', 'sm')}>
                <Plus aria-hidden className="h-4 w-4" /> Add reward
              </button>
            </div>
            {config.rewards.length === 0 && (
              <p className="dx-form dx-hint">No rewards yet. Add one to grant roles by level.</p>
            )}
            {config.rewards.map((reward, index) => (
              <div key={index} className="dx-reward">
                <input
                  type="number"
                  min={1}
                  className={inputClass}
                  aria-label="At level"
                  title="At level"
                  value={reward.level}
                  onChange={(e) => patchReward(index, { level: clampInt(e.target.value, 1, 1) })}
                />
                <RoleSelect
                  roles={roles}
                  placeholder="Select a role…"
                  selected={reward.roleId ? [reward.roleId] : []}
                  onChange={(ids) => patchReward(index, { roleId: ids[0] ?? '' })}
                />
                <button
                  type="button"
                  onClick={() => removeReward(index)}
                  className="n-btn n-btn-icon"
                  aria-label={`Remove the level ${reward.level} reward`}
                >
                  <Trash2 aria-hidden className="h-4 w-4" />
                </button>
                <p className="dx-hint">
                  Level {reward.level}: {xpFor(reward.level).toLocaleString('en-US')} XP, reached{' '}
                  {span(daysTo(reward.level))}.
                </p>
              </div>
            ))}
            <div className="dx-form">
              <Toggle
                title="Stack reward roles"
                description="Keep lower roles instead of replacing them."
                checked={config.roleRewardStack}
                onChange={(next) => update('roleRewardStack', next)}
              />
            </div>
          </section>

          <section className="n-card" aria-label="XP restrictions">
            <div className="dx-head">
              <div>
                <h2 className="n-h2">No XP here</h2>
                <p>Good for bots, spam and command channels.</p>
              </div>
            </div>
            <div className="dx-form">
              <Field label="No-XP roles">
                <RoleSelect
                  roles={roles}
                  multiple
                  selected={config.noXpRoleIds}
                  onChange={(ids) => update('noXpRoleIds', ids)}
                />
              </Field>
              <Field label="No-XP channels">
                <ChannelSelect
                  channels={channels}
                  multiple
                  only="text"
                  selected={config.noXpChannelIds}
                  onChange={(ids) => update('noXpChannelIds', ids)}
                />
              </Field>
            </div>
          </section>
        </div>
      </div>

      <SaveBar pending={pending} status={status} unsaved={unsaved} onSave={save} />
    </div>
  );
}
