'use client';

import { useEffect, useState } from 'react';
import type { RewardAlertCardData } from '../../../components/twitch/reward-alert-card';
import { RewardSticker } from '../../../components/twitch/reward-sticker';
import {
  REWARD_ALERTS_SOURCE_SIZE,
  REWARD_ALERT_GAP_MS,
  REWARD_ALERT_OUT_MS,
} from '../../../lib/reward-alerts';
import { playRewardChime, unlockRewardChime } from '../../../lib/reward-alert-sound';

/**
 * DEV ONLY: plays the sample alerts one after another with the overlay's own
 * timings (in, N seconds, out, a short gap), so the animation can be watched
 * without OBS or Redis. "Replay" starts again from the first one, with the chime.
 * The box is the suggested OBS source size and crops like OBS does.
 */
export function RewardAlertReplay({
  alerts,
  seconds,
  light = false,
}: {
  alerts: readonly RewardAlertCardData[];
  seconds: number;
  /** The page has the light backdrop (?bg=light). */
  light?: boolean;
}) {
  const [run, setRun] = useState(0);
  const [shown, setShown] = useState<{ index: number; leaving: boolean } | null>(null);

  useEffect(() => {
    let stopped = false;
    const timers: ReturnType<typeof setTimeout>[] = [];
    const later = (ms: number, fn: () => void) =>
      timers.push(setTimeout(() => !stopped && fn(), ms));
    const show = (index: number) => {
      if (index >= alerts.length) return setShown(null);
      setShown({ index, leaving: false });
      if (run > 0) playRewardChime(60);
      later(seconds * 1000, () => {
        setShown({ index, leaving: true });
        later(REWARD_ALERT_OUT_MS, () => {
          setShown(null);
          later(REWARD_ALERT_GAP_MS, () => show(index + 1));
        });
      });
    };
    show(0);
    return () => {
      stopped = true;
      timers.forEach(clearTimeout);
    };
  }, [alerts, seconds, run]);

  const alert = shown ? alerts[shown.index] : undefined;
  return (
    <div className="flex flex-col gap-3">
      <div
        // Same as the overlay: a fixed box, 12px padding, the card centred,
        // anything outside cut off.
        className="box-border grid w-full place-items-center overflow-hidden rounded-lg p-3"
        style={{
          maxWidth: REWARD_ALERTS_SOURCE_SIZE.width,
          height: REWARD_ALERTS_SOURCE_SIZE.height,
          outline: light ? '1px solid rgba(0,0,0,.15)' : '1px solid rgba(255,255,255,.1)',
          backgroundColor: '#2a2a31',
          backgroundImage:
            'linear-gradient(45deg,#33333b 25%,transparent 25%),linear-gradient(-45deg,#33333b 25%,transparent 25%),linear-gradient(45deg,transparent 75%,#33333b 75%),linear-gradient(-45deg,transparent 75%,#33333b 75%)',
          backgroundSize: '20px 20px',
          backgroundPosition: '0 0,0 10px,10px -10px,-10px 0',
        }}
      >
        {alert && shown && (
          <RewardSticker
            key={`${run}-${shown.index}`}
            alert={alert}
            leaving={shown.leaving}
            seconds={seconds}
          />
        )}
      </div>
      <button
        type="button"
        className={`w-fit rounded-md border px-3 py-1.5 text-sm ${
          light
            ? 'border-black/20 text-zinc-900 hover:bg-black/5'
            : 'border-white/20 text-white hover:bg-white/10'
        }`}
        onClick={() => {
          unlockRewardChime();
          setRun((n) => n + 1);
        }}
      >
        Replay (with chime)
      </button>
    </div>
  );
}
