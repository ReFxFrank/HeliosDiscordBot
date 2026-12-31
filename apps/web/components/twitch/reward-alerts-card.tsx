'use client';

import { useState, useTransition } from 'react';
import { Play, Send } from 'lucide-react';
import {
  REWARD_ALERT_DEFAULT_COLOR,
  REWARD_ALERT_SECONDS_MAX,
  REWARD_ALERT_SECONDS_MIN,
  REWARD_ALERT_SOUND_VOLUME_DEFAULT,
  type TwitchRewardOverlay,
} from '@refx/shared';
import { Card } from '../ui/glass-card';
import { Field } from '../ui/form';
import { buttonClass } from '../ui/button';
import { NumberInput, ToggleRow } from './ui';
import { OverlayLinkField } from './overlay-link-field';
import { RewardSticker, RewardStickerStyles } from './reward-sticker';
import { rewardAlertTest, type RewardAlertTestSample } from '../../lib/reward-alert-actions';
import { REWARD_ALERTS_SOURCE_SIZE, sampleRewardAlert } from '../../lib/reward-alerts';
import { playRewardChime, unlockRewardChime } from '../../lib/reward-alert-sound';
import type { Reward } from './rewards-form';

/** The fields of a reward the test and the preview use. */
export type RewardAlertSampleReward = Pick<
  Reward,
  'title' | 'color' | 'icon' | 'input' | 'inputHint' | 'cost' | 'sound' | 'soundVolume'
>;

/** A reward to test with when there are none yet. */
const SAMPLE_REWARD: RewardAlertSampleReward = {
  title: 'Hydrate',
  color: REWARD_ALERT_DEFAULT_COLOR,
  icon: '',
  input: 'none',
  inputHint: '',
  cost: 250,
  sound: '',
  soundVolume: REWARD_ALERT_SOUND_VOLUME_DEFAULT,
};

/** The overlay settings a test is shown with (as edited, saved or not). */
export type RewardAlertTestOverlay = Pick<TwitchRewardOverlay, 'seconds' | 'volume' | 'showInput'>;

/**
 * "Send test alert": pushes a made-up redeem of the reward as it's set up on
 * screen (saved or not) to the overlay in OBS, shown with the overlay
 * settings as edited too.
 */
export function RewardAlertTestButton({
  guildId,
  reward,
  currency,
  overlay,
  label = 'Send test alert',
}: {
  guildId: string;
  reward: RewardAlertSampleReward;
  currency: string;
  overlay: RewardAlertTestOverlay;
  label?: string;
}) {
  const [pending, startTransition] = useTransition();
  const [message, setMessage] = useState<{ ok: boolean; text: string } | null>(null);
  const send = () => {
    const sample: RewardAlertTestSample = {
      title: reward.title,
      color: reward.color,
      icon: reward.icon,
      sound: reward.sound,
      soundVolume: reward.soundVolume,
      input: reward.input,
      inputHint: reward.inputHint,
      cost: Number.isFinite(reward.cost) ? reward.cost : 0,
      currency,
      seconds: overlay.seconds,
      volume: overlay.volume,
      showInput: overlay.showInput,
    };
    startTransition(async () => {
      try {
        const result = await rewardAlertTest(guildId, sample);
        setMessage(
          result.ok
            ? { ok: !result.note, text: result.note ?? 'Sent. It should pop up in OBS now.' }
            : { ok: false, text: result.error ?? 'Couldn’t send the test.' },
        );
      } catch {
        setMessage({ ok: false, text: 'Couldn’t send the test. Try again.' });
      }
    });
  };
  return (
    <div className="flex flex-wrap items-center gap-3">
      <button
        type="button"
        onClick={send}
        disabled={pending}
        className={buttonClass('secondary', 'sm')}
      >
        <Send className="h-3.5 w-3.5" aria-hidden />
        {pending ? 'Sending…' : label}
      </button>
      {message && (
        <span
          className={`text-xs ${message.ok ? 'text-[var(--color-success)]' : 'text-[var(--color-warning)]'}`}
        >
          {message.text}
        </span>
      )}
    </div>
  );
}

/** A small, still copy of the card as it'll look on stream. */
export function RewardAlertPreview({
  reward,
  currency,
  showInput,
}: {
  reward: RewardAlertSampleReward;
  currency: string;
  showInput: boolean;
}) {
  return (
    <div
      className="overflow-hidden rounded-lg border border-[var(--color-line)] p-4"
      style={{
        // A checkerboard, like OBS shows a see-through source.
        backgroundColor: '#2a2a31',
        backgroundImage:
          'linear-gradient(45deg,#33333b 25%,transparent 25%),linear-gradient(-45deg,#33333b 25%,transparent 25%),linear-gradient(45deg,transparent 75%,#33333b 75%),linear-gradient(-45deg,transparent 75%,#33333b 75%)',
        backgroundSize: '20px 20px',
        backgroundPosition: '0 0,0 10px,10px -10px,-10px 0',
      }}
    >
      {/* Smaller on phones, or the reward's name doesn't fit. */}
      <div className="flex justify-center max-sm:[zoom:0.6]">
        <RewardSticker alert={sampleRewardAlert(reward, currency, { showInput })} still />
      </div>
    </div>
  );
}

/**
 * The Rewards page's "On-screen alerts" card: the OBS link, the settings,
 * a preview and the test button.
 */
export function RewardAlertsCard({
  guildId,
  overlayUrl,
  value,
  onChange,
  reward,
  currency,
}: {
  guildId: string;
  /** The secret overlay address, or null where there's none (previews). */
  overlayUrl: string | null;
  value: TwitchRewardOverlay;
  onChange: (change: Partial<TwitchRewardOverlay>) => void;
  /** The reward the preview and test use (the first one, as edited). */
  reward: RewardAlertSampleReward | null;
  currency: string;
}) {
  const sample = reward ?? SAMPLE_REWARD;
  return (
    <Card className="flex flex-col gap-4 p-5">
      <RewardStickerStyles />
      <ToggleRow
        title="On-screen alerts"
        description="A card pops up on stream for every redeem, like Twitch’s channel points alerts, from chat and the website."
        checked={value.enabled}
        onChange={(enabled) => onChange({ enabled })}
      />

      {overlayUrl && (
        <OverlayLinkField
          guildId={guildId}
          purpose="rewards"
          label="OBS browser source"
          value={overlayUrl}
          hint={`Add a Browser Source with this address, ${REWARD_ALERTS_SOURCE_SIZE.width} × ${REWARD_ALERTS_SOURCE_SIZE.height}, and move it where you want the alerts. The card sits in the middle and is see-through around it. Keep the link secret.`}
        />
      )}

      <div className="grid gap-3 sm:grid-cols-2">
        <Field
          label="Seconds on screen"
          hint={`Each alert, ${REWARD_ALERT_SECONDS_MIN} to ${REWARD_ALERT_SECONDS_MAX}. More redeems wait their turn.`}
        >
          <NumberInput
            value={value.seconds}
            min={REWARD_ALERT_SECONDS_MIN}
            max={REWARD_ALERT_SECONDS_MAX}
            onChange={(seconds) => onChange({ seconds })}
          />
        </Field>
        <Field label="Sound volume (%)" hint="For every reward’s sound. 0 = silent.">
          <div className="flex gap-2">
            <NumberInput
              value={value.volume}
              min={0}
              max={100}
              onChange={(volume) => onChange({ volume })}
            />
            <button
              type="button"
              className={buttonClass('secondary', 'md')}
              aria-label="Play the chime"
              onClick={() => {
                unlockRewardChime();
                playRewardChime(Number.isFinite(value.volume) ? value.volume : 0);
              }}
            >
              <Play className="h-4 w-4" aria-hidden />
            </button>
          </div>
        </Field>
      </div>
      <ToggleRow
        title="Show what viewers typed"
        description="For rewards that take text. Blocked terms are checked first; if the text has one, the alert shows without it."
        checked={value.showInput}
        onChange={(showInput) => onChange({ showInput })}
      />

      <RewardAlertPreview reward={sample} currency={currency} showInput={value.showInput} />
      <RewardAlertTestButton
        guildId={guildId}
        reward={sample}
        currency={currency}
        overlay={value}
      />
      <p className="text-xs text-[var(--color-fg-muted)]">
        Each reward’s colour, icon and sound are set in the reward itself, on the Rewards tab.
      </p>
    </Card>
  );
}
