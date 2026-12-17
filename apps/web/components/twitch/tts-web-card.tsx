'use client';

import Link from 'next/link';
import { ExternalLink } from 'lucide-react';
import {
  TWITCH_TTS_VOICES,
  rewardPerks,
  ttsWebVoices,
  type TwitchChatConfig,
  type TwitchTtsVoice,
} from '@refx/shared';
import type { ViewerSiteAccess } from '../../lib/viewer-site';
import { ttsWebProblem } from '../../lib/viewer-tts';
import { Badge } from '../ui/badge';
import { buttonClass } from '../ui/button';
import { GlassCard } from '../ui/glass-card';
import { CopyField, ToggleRow } from './ui';
import { useDashboardPath } from '../dashboard-links';

type Tts = TwitchChatConfig['tts'];

/**
 * The TTS page's "Viewer website" card: the switch for TTS on the viewer
 * site (/c/<channel>/tts), which voices viewers may pick there (the main
 * voice always), what it costs (the !tts price with the Rewards page's role
 * pricing) and the public link. Saved with the rest of the TTS settings.
 */
export function TtsWebCard({
  guildId,
  config,
  tts,
  onChange,
  siteUrl,
  siteAccess,
  pollyReady,
}: {
  guildId: string;
  /** The saved settings (channel, Points, the viewer site, role pricing). */
  config: TwitchChatConfig;
  /** The TTS section as edited (not saved yet). */
  tts: Tts;
  onChange: (web: Tts['web']) => void;
  /** https://…/c/<channel>/tts, or null without a channel. */
  siteUrl: string | null;
  /**
   * What the broadcaster's token lets the bot check (bans, AutoMod, mods and
   * VIPs): without it every website TTS is refunded as "couldn't be checked".
   */
  siteAccess: ViewerSiteAccess;
  /** Amazon Polly voices work here (else they're read by the built-in voice). */
  pollyReady: boolean;
}) {
  const dash = useDashboardPath();
  const { web } = tts;
  const problem = web.enabled ? ttsWebProblem(config, tts) : null;
  const allowed = new Set<string>(ttsWebVoices(tts));
  const currency = config.points.name.trim() || 'points';
  const perks = rewardPerks(config.rewards.pricing);
  const cost = tts.command.cost;
  const savedOn = config.tts.web.enabled && !ttsWebProblem(config, config.tts);

  const toggleVoice = (id: TwitchTtsVoice, on: boolean) => {
    const next = new Set(web.voices);
    if (on) next.add(id);
    else next.delete(id);
    onChange({ ...web, voices: TWITCH_TTS_VOICES.map((voice) => voice.id).filter((voice) => next.has(voice)) });
  };

  return (
    <GlassCard className="flex flex-col gap-4 p-5">
      <div className="flex flex-wrap items-center gap-2">
        <h3 className="text-sm font-semibold text-[var(--color-fg)]">Viewer website</h3>
        {web.enabled &&
          (problem ? (
            <Badge tone="warning" dot>
              Closed
            </Badge>
          ) : siteAccess !== 'ok' ? (
            <Badge tone="warning" dot>
              Can’t check messages
            </Badge>
          ) : (
            <Badge tone="success" dot>
              {savedOn ? 'Open' : 'Opens when you save'}
            </Badge>
          ))}
      </div>
      <ToggleRow
        title="Let viewers send TTS on the website"
        description="Viewers sign in with Twitch on your viewer site, type a message and pick a voice. It goes through the same checks, queue and refunds as !tts, and the bot says in chat that it came from the website."
        checked={web.enabled}
        onChange={(enabled) => onChange({ ...web, enabled })}
      />

      {problem && (
        <p className="rounded-lg border border-[var(--color-warning)]/30 bg-[var(--color-warning)]/10 px-3 py-2 text-sm text-[var(--color-warning)]">
          {problem}
        </p>
      )}

      {web.enabled && !problem && siteAccess !== 'ok' && (
        <p className="rounded-lg border border-[var(--color-warning)]/30 bg-[var(--color-warning)]/10 px-3 py-2 text-sm text-[var(--color-warning)]">
          {siteAccess === 'reconnect' ? 'Reconnect' : 'Connect'} the broadcaster on the{' '}
          <Link href={dash(guildId, '/twitch')} className="underline">
            Overview page
          </Link>
          . Until then the bot can’t check bans or AutoMod for website messages, so it gives every
          one back instead of reading it, and everyone pays the base price there (you stay free).
        </p>
      )}

      {web.enabled && (
        <>
          <div className="flex flex-col gap-2">
            <p className="text-sm font-medium text-[var(--color-fg-secondary)]">Voices viewers can pick</p>
            <ul className="grid gap-1.5 sm:grid-cols-2 lg:grid-cols-3">
              {TWITCH_TTS_VOICES.map((voice) => {
                const main = voice.id === tts.voice;
                const checked = main || allowed.has(voice.id);
                return (
                  <li key={voice.id}>
                    <label className="flex min-h-9 items-center gap-2 rounded-lg border border-[var(--color-line)] bg-[var(--color-surface-sunken)] px-3 py-1.5 text-sm text-[var(--color-fg-secondary)]">
                      <input
                        type="checkbox"
                        className="h-4 w-4 accent-[var(--color-accent)]"
                        checked={checked}
                        disabled={main}
                        onChange={(event) => toggleVoice(voice.id, event.target.checked)}
                      />
                      <span className="min-w-0 flex-1 truncate" title={voice.label}>
                        {voice.label.replace(/ — .*$/, '')}
                      </span>
                      {main && <Badge tone="accent">main voice</Badge>}
                    </label>
                  </li>
                );
              })}
            </ul>
            <p className="text-xs text-[var(--color-fg-muted)]">
              Your main voice (chosen above) is always on the list and is picked first.
              {!pollyReady &&
                ' Amazon Polly voices aren’t working on this server, so they’re read by the built-in voice for now.'}
            </p>
          </div>

          <p className="text-xs text-[var(--color-fg-muted)]">
            Costs the same as !tts: {cost > 0 ? `${cost.toLocaleString('en-US')} ${currency}` : 'free'}
            {cost > 0 && (perks ? `, with the Rewards role pricing (${perks})` : ', no role pricing set')}. The
            same prices apply to !tts in chat. Change the pricing on the{' '}
            <Link href={dash(guildId, '/twitch/rewards')} className="text-[var(--color-fg-secondary)] underline">
              Rewards page
            </Link>
            . Anything refused, skipped or expired is refunded.
          </p>

          <p className="text-xs text-[var(--color-fg-muted)]">
            Twitch’s own chat rules apply too, as if the message were typed in chat: AutoMod, and
            emote-only, subscribers-only and followers-only chat (as in chat, mods skip them all
            and VIPs skip followers- and subscribers-only). A message Twitch would hold or block is
            refunded. Verified email or phone and
            account-age settings can’t be checked from the website.
          </p>

          {siteUrl && (
            <div className="flex flex-col gap-2">
              <CopyField
                label="Public link"
                value={siteUrl}
                hint="Put it in your Twitch panels or a chat command so viewers can find it."
              />
              {savedOn && (
                <a
                  href={siteUrl}
                  target="_blank"
                  rel="noopener noreferrer"
                  className={`${buttonClass('ghost', 'sm')} self-start`}
                >
                  <ExternalLink className="h-4 w-4" aria-hidden /> Open the TTS page
                </a>
              )}
            </div>
          )}
        </>
      )}
    </GlassCard>
  );
}
