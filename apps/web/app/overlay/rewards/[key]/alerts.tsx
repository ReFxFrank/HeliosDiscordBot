'use client';

import { useEffect, useState } from 'react';
import type { TwitchRewardAlert } from '@refx/shared';
import { RewardSticker, RewardStickerStyles } from '../../../../components/twitch/reward-sticker';
import { KeepPlaying } from '../../../../components/twitch/stream-alerts/stickers';
import {
  DEFAULT_REWARD_ALERTS_SETTINGS,
  REWARD_ALERTS_POLL_MS,
  REWARD_ALERT_GAP_MS,
  REWARD_ALERT_OUT_MS,
  queueRewardAlerts,
  rememberRewardAlert,
  settingsForRewardAlert,
  type RewardAlertsPollResponse,
  type RewardAlertsSettings,
} from '../../../../lib/reward-alerts';
import { playRewardSound, stopRewardSound } from '../../../../lib/reward-alert-sound';

interface Shown {
  alert: TwitchRewardAlert;
  leaving: boolean;
  seconds: number;
}

/**
 * Asks for new alerts about once a second and shows them one at a time, each
 * for the channel's "seconds" setting, with its reward's sound. More alerts wait their
 * turn in a short queue. Shows nothing at all while idle.
 */
export function RewardAlerts({ apiKey }: { apiKey: string }) {
  const [shown, setShown] = useState<Shown | null>(null);

  useEffect(() => {
    let stopped = false;
    let polling = false;
    let busy = false;
    let after: number | null = null;
    let settings: RewardAlertsSettings = DEFAULT_REWARD_ALERTS_SETTINGS;
    let queue: TwitchRewardAlert[] = [];
    const seen = new Set<string>();
    const timers = new Set<ReturnType<typeof setTimeout>>();
    const later = (ms: number, fn: () => void) => {
      const timer = setTimeout(() => {
        timers.delete(timer);
        if (!stopped) fn();
      }, ms);
      timers.add(timer);
    };

    const showNext = () => {
      if (busy || stopped) return;
      const alert = queue.shift();
      if (!alert) return;
      busy = true;
      rememberRewardAlert(seen, alert.id);
      // A test brings the settings as edited on the dashboard (saved or not).
      const { seconds, volume, showInput } = settingsForRewardAlert(alert, settings);
      setShown({ alert: showInput ? alert : { ...alert, input: null }, leaving: false, seconds });
      playRewardSound(alert, volume);
      later(seconds * 1000, () => {
        setShown((current) => (current ? { ...current, leaving: true } : current));
        later(REWARD_ALERT_OUT_MS, () => {
          setShown(null);
          later(REWARD_ALERT_GAP_MS, () => {
            busy = false;
            showNext();
          });
        });
      });
    };

    const poll = async () => {
      if (polling || stopped) return;
      polling = true;
      try {
        const res = await fetch(`/api/reward-alerts/${apiKey}`, {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ after }),
          cache: 'no-store',
        });
        if (!res.ok || stopped) return;
        const reply = (await res.json()) as RewardAlertsPollResponse;
        settings = reply.settings ?? DEFAULT_REWARD_ALERTS_SETTINGS;
        // A smaller number than ours means the list started again (Redis was
        // emptied): follow it, or new alerts would be skipped.
        after = typeof reply.seq === 'number' ? reply.seq : after;
        queue = queueRewardAlerts(queue, Array.isArray(reply.alerts) ? reply.alerts : [], seen);
        showNext();
      } catch {
        // Offline for a moment: the next poll tries again.
      } finally {
        polling = false;
      }
    };

    const interval = setInterval(() => void poll(), REWARD_ALERTS_POLL_MS);
    void poll();
    return () => {
      stopped = true;
      clearInterval(interval);
      for (const timer of timers) clearTimeout(timer);
      timers.clear();
      stopRewardSound();
    };
  }, [apiKey]);

  return (
    <div
      style={{
        position: 'fixed',
        inset: 0,
        display: 'grid',
        placeItems: 'center',
        padding: 12,
        background: 'transparent',
        pointerEvents: 'none',
      }}
    >
      {shown && (
        // A card that can't be drawn is left out; the timers go on to the next one.
        <KeepPlaying key={shown.alert.id}>
          <RewardSticker alert={shown.alert} leaving={shown.leaving} seconds={shown.seconds} />
        </KeepPlaying>
      )}
      <RewardStickerStyles />
    </div>
  );
}
