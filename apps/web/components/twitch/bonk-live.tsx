'use client';

import { useCallback, useEffect, useRef, useState, useTransition, type ReactNode } from 'react';
import { Crosshair, Gem, Hammer, Loader2, Trash2, Users, Zap } from 'lucide-react';
import type { TwitchBonkCalibrationStep, TwitchBonkOverlayStatus } from '@refx/shared';
import {
  bonkCalibrate,
  bonkForgetCalibration,
  bonkStatus,
  bonkTest,
  type BonkActionResult,
} from '../../lib/twitch-bonk-actions';
import { BONK_TEST_BITS, bonkCalibrationProblem, type BonkTest } from '../../lib/twitch-bonk';
import { GlassCard } from '../ui/glass-card';
import { buttonClass } from '../ui/button';
import { Badge } from './ui';
import {
  bonkAgo,
  bonkCalibrating,
  bonkCalibrationPosition,
  bonkStatusRefreshMs,
  bonkVtsInfo,
  type BonkTone,
} from './bonk-form';

/** A model the overlay has been calibrated for. */
export interface BonkModelRow {
  modelId: string;
  modelName: string;
  /** ISO time it was last calibrated. */
  updatedAt: string;
}

type CalibrateStep = 'start' | 'next' | 'cancel';

/** How long to wait for the overlay to act on a calibration step before giving up. */
const CALIBRATE_WAIT_MS = 10_000;

const TESTS: { what: BonkTest; label: string; icon: typeof Hammer; hint: string }[] = [
  { what: 'single', label: 'Bonk', icon: Hammer, hint: 'One item, like !bonk.' },
  { what: 'barrage', label: 'Barrage', icon: Zap, hint: 'A barrage, like !barrage.' },
  {
    what: 'bits',
    label: 'Bits',
    icon: Gem,
    hint: `Bit gems for a ${BONK_TEST_BITS.toLocaleString('en-US')} bit cheer.`,
  },
  { what: 'raid', label: 'Raid', icon: Users, hint: 'Your own emotes, like a raid.' },
];

const TONE_TEXT: Record<BonkTone, string> = {
  good: 'text-[var(--color-success)]',
  warn: 'text-[var(--color-warning)]',
  bad: 'text-[var(--color-danger)]',
};

function StatusLine({
  tone,
  title,
  children,
}: {
  tone: BonkTone | 'muted';
  title: string;
  children?: ReactNode;
}) {
  const dot =
    tone === 'good'
      ? 'bg-[var(--color-success)]'
      : tone === 'bad'
        ? 'bg-[var(--color-danger)]'
        : tone === 'warn'
          ? 'bg-[var(--color-warning)]'
          : 'bg-[var(--color-fg-subtle)]';
  return (
    <div className="flex min-w-0 items-start gap-2.5">
      <span className={`mt-1.5 h-2 w-2 shrink-0 rounded-full ${dot}`} />
      <div className="min-w-0">
        <p className="text-sm text-[var(--color-fg)]">{title}</p>
        {children && (
          <p className="text-xs text-[var(--color-fg-muted)]" suppressHydrationWarning>
            {children}
          </p>
        )}
      </div>
    </div>
  );
}

function CardTitle({ title, hint }: { title: string; hint?: ReactNode }) {
  return (
    <div>
      <h3 className="text-sm font-semibold text-[var(--color-fg)]">{title}</h3>
      {hint && <p className="text-xs text-[var(--color-fg-muted)]">{hint}</p>}
    </div>
  );
}

/** The instructions for the calibration step the overlay is on. */
function stepText(step: TwitchBonkCalibrationStep): { title: string; body: string } | null {
  if (step === 'step1') {
    return {
      title: 'Step 1 of 2: smallest size',
      body: 'Your model was shrunk to its smallest size and a cross appeared in the middle of the overlay. In VTube Studio, drag the model so its face sits on the cross, then press Next.',
    };
  }
  if (step === 'step2') {
    return {
      title: 'Step 2 of 2: biggest size',
      body: 'Now it’s at its biggest size. Drag it again so its face is on the cross, then press Next. Your model goes back where it was afterwards.',
    };
  }
  return null;
}

/**
 * The live part of the Bonk page: whether the OBS overlay and VTube Studio are
 * connected, test throws, and the calibration wizard (carried out by the
 * overlay, which reports its step back on every poll).
 */
export function BonkLive({
  guildId,
  initialStatus,
  initialModels,
  vtsPort,
  bonkOn,
  moduleEnabled,
  stage,
  onTest,
  tabs,
  setupOpen = true,
}: {
  guildId: string;
  initialStatus: TwitchBonkOverlayStatus | null;
  initialModels: BonkModelRow[];
  /** The saved VTube Studio port, for the hints. */
  vtsPort: number;
  /** The Twitch Chat module and Bonk are both on (as saved). */
  bonkOn: boolean;
  moduleEnabled: boolean;
  /** The picture the test buttons sit under. */
  stage?: ReactNode;
  /** A test button was pressed, so the stage can show it too. */
  onTest?: (what: BonkTest) => void;
  tabs?: ReactNode;
  /** Calibration shows on the Setup tab, and always while it's running or has just ended. */
  setupOpen?: boolean;
}) {
  const [status, setStatus] = useState(initialStatus);
  const [models, setModels] = useState(initialModels);
  const [now, setNow] = useState(() => Date.now());
  const [testing, startTest] = useTransition();
  const [testResult, setTestResult] = useState<{ tone: BonkTone; message: string } | null>(null);
  const [sending, startSend] = useTransition();
  /** A calibration step sent to the overlay that it hasn't acted on yet. */
  const [waiting, setWaiting] = useState<{
    step: CalibrateStep;
    from: string;
    at: number;
  } | null>(null);
  const [calibrateError, setCalibrateError] = useState<string | null>(null);
  const [forgetting, setForgetting] = useState<string | null>(null);
  const [forgetError, setForgetError] = useState<string | null>(null);

  const step = status?.calibration.step ?? 'idle';
  const message = status?.calibration.message ?? null;
  const calibrating = bonkCalibrating(step) || waiting !== null;
  const calibratingRef = useRef(calibrating);
  useEffect(() => {
    calibratingRef.current = calibrating;
  }, [calibrating]);

  /** Fetch the overlay's status now. */
  const refresh = useCallback(async () => {
    try {
      const next = await bonkStatus(guildId);
      setStatus(next.status);
      setModels(next.models);
    } catch {
      // Keep showing the last status; the next poll tries again.
    }
    setNow(Date.now());
  }, [guildId]);

  // Keep the status current while the page is open (faster while calibrating).
  useEffect(() => {
    let stopped = false;
    let timer: ReturnType<typeof setTimeout> | undefined;
    const tick = async () => {
      if (document.visibilityState === 'visible') await refresh();
      if (!stopped) timer = setTimeout(tick, bonkStatusRefreshMs(calibratingRef.current));
    };
    timer = setTimeout(tick, bonkStatusRefreshMs(calibratingRef.current));
    return () => {
      stopped = true;
      if (timer) clearTimeout(timer);
    };
  }, [refresh]);

  // A sent step is done once the overlay reports a different position: a new
  // step or message, or (for a repeated identical answer) a new handled-step count.
  const position = bonkCalibrationPosition(status);
  useEffect(() => {
    if (!waiting) return;
    if (position !== waiting.from) {
      setWaiting(null);
      return;
    }
    const left = waiting.at + CALIBRATE_WAIT_MS - Date.now();
    const timer = setTimeout(
      () => {
        setWaiting(null);
        // Still checking in: it got the step (it just didn't need to change
        // anything on screen). Gone: say so.
        if (!status) {
          setCalibrateError(
            'The overlay didn’t answer. Check that OBS is open with the Bonk overlay.',
          );
        }
      },
      Math.max(0, left),
    );
    return () => clearTimeout(timer);
  }, [waiting, position, status]);

  const runTest = (what: BonkTest) => {
    onTest?.(what);
    startTest(async () => {
      const result = await bonkTest(guildId, what).catch((): BonkActionResult => ({
        ok: false,
        error: 'Couldn’t reach the dashboard. Try again in a moment.',
      }));
      setTestResult(
        result.ok
          ? {
              tone: result.note ? 'warn' : 'good',
              message: result.note ?? 'Sent. It should land on the overlay within a second.',
            }
          : { tone: 'bad', message: result.error ?? 'The test couldn’t be sent.' },
      );
    });
  };

  const calibrate = (next: CalibrateStep) =>
    startSend(async () => {
      setCalibrateError(null);
      const result = await bonkCalibrate(guildId, next).catch((): BonkActionResult => ({
        ok: false,
        error: 'Couldn’t reach the dashboard. Try again in a moment.',
      }));
      if (!result.ok) {
        setCalibrateError(result.error ?? 'Couldn’t reach the overlay.');
        return;
      }
      setWaiting({ step: next, from: position, at: Date.now() });
      await refresh();
    });

  const forget = (model: BonkModelRow) => {
    if (
      !window.confirm(
        `Forget the calibration for “${model.modelName}”? Throws aim at the fallback spot until you calibrate it again.`,
      )
    ) {
      return;
    }
    setForgetting(model.modelId);
    setForgetError(null);
    void bonkForgetCalibration(guildId, model.modelId)
      .then(async (result) => {
        if (!result.ok) {
          setForgetError(result.error ?? 'Couldn’t forget it.');
          return;
        }
        setModels((list) => list.filter((row) => row.modelId !== model.modelId));
        await refresh();
      })
      .catch(() => setForgetError('Couldn’t forget it.'))
      .finally(() => setForgetting(null));
  };

  const vts = status ? bonkVtsInfo(status.vts, vtsPort) : null;
  const problem = bonkCalibrationProblem(status);
  const instructions = stepText(step);
  const loadedId = status?.vts === 'connected' ? status.model?.id : undefined;

  return (
    <>
      <GlassCard className="bonk-card">
        {stage}
        <div className="flex flex-col gap-2 p-4">
          <div className="flex flex-wrap items-center gap-2" role="group" aria-label="Test throws">
            {TESTS.map(({ what, label, icon: Icon, hint }, i) => (
              <button
                key={what}
                type="button"
                disabled={testing}
                onClick={() => runTest(what)}
                title={hint}
                className={buttonClass(i === 0 ? 'primary' : 'secondary')}
              >
                <Icon className="h-4 w-4" aria-hidden />
                {label}
              </button>
            ))}
            <p className="min-w-52 flex-1 text-xs text-[var(--color-fg-muted)]">
              These buttons also throw on the OBS overlay. They work while offline and cost nothing.
              Raid tests throw your channel’s own emotes there.
            </p>
          </div>
          {testResult && (
            <p role="status" className={`text-xs ${TONE_TEXT[testResult.tone]}`}>
              {testResult.message}
            </p>
          )}
        </div>
      </GlassCard>

      <GlassCard className="grid gap-3 p-4 sm:grid-cols-3">
        {status ? (
          <StatusLine tone="good" title="Overlay connected">
            OBS checked in {bonkAgo(status.at, now)}.
          </StatusLine>
        ) : (
          <StatusLine tone="warn" title="Overlay not connected">
            Add the OBS link (Setup tab) as a browser source and keep OBS open.
          </StatusLine>
        )}
        {vts ? (
          <StatusLine tone={vts.tone} title={vts.title}>
            {vts.hint}
          </StatusLine>
        ) : (
          <StatusLine tone="muted" title="VTube Studio unknown">
            The overlay checks VTube Studio once it’s open in OBS.
          </StatusLine>
        )}
        {status?.vts === 'connected' && status.model ? (
          <StatusLine
            tone={status.calibrated ? 'good' : 'warn'}
            title={`${status.model.name} loaded`}
          >
            {status.calibrated
              ? 'Calibrated: throws aim at its face.'
              : 'Not calibrated yet: throws aim at the fallback spot until you calibrate it (Setup tab).'}
          </StatusLine>
        ) : (
          <StatusLine tone="muted" title="No model loaded">
            {status?.vts === 'connected'
              ? 'Load a model in VTube Studio.'
              : 'Shown once VTube Studio is connected.'}
          </StatusLine>
        )}
      </GlassCard>

      {(!moduleEnabled || !bonkOn) && (
        <p className="rounded-lg border border-[var(--color-warning)]/30 bg-[var(--color-warning)]/10 px-3 py-2 text-sm text-[var(--color-warning)]">
          {!moduleEnabled
            ? 'The Twitch chat bot is turned off on the Overview page, so viewers can’t throw anything. Setup and calibration still work.'
            : 'Bonk is turned off at the top, so viewers can’t throw anything. Turn it on and save when you’re ready. Setup and calibration still work.'}
        </p>
      )}

      {tabs}

      {(setupOpen || calibrating || step === 'done' || step === 'failed' || calibrateError) && (
        <GlassCard className="flex flex-col gap-4 p-5">
          <CardTitle
            title="Calibration"
            hint="Teaches the overlay where your model’s face is at its smallest and biggest size, so throws land on it wherever you move or resize it. Do it once per model."
          />

          {instructions ? (
            <div className="flex flex-col gap-3 rounded-lg border border-[var(--color-accent-line)] bg-[var(--color-accent-soft)] p-4">
              <p className="flex items-center gap-2 text-sm font-medium text-[var(--color-fg)]">
                <Crosshair className="h-4 w-4 shrink-0" aria-hidden />
                {instructions.title}
              </p>
              <p className="text-sm text-[var(--color-fg-secondary)]">{instructions.body}</p>
              {message && (
                <p className="text-sm text-[var(--color-warning)]" role="status">
                  {message}
                </p>
              )}
              <div className="flex flex-wrap items-center gap-2">
                <button
                  type="button"
                  disabled={sending || waiting !== null}
                  onClick={() => calibrate('next')}
                  className={buttonClass('primary')}
                >
                  {waiting?.step === 'next' && <Loader2 className="h-4 w-4 animate-spin" />}
                  Next
                </button>
                <button
                  type="button"
                  disabled={sending || waiting?.step === 'cancel'}
                  onClick={() => calibrate('cancel')}
                  className={buttonClass('secondary')}
                >
                  Cancel
                </button>
              </div>
            </div>
          ) : step === 'saving' ? (
            <p className="flex items-center gap-2 text-sm text-[var(--color-fg-secondary)]">
              <Loader2 className="h-4 w-4 animate-spin" /> Saving the calibration…
            </p>
          ) : (
            <div className="flex flex-col gap-3">
              {step === 'done' && (
                <p className="text-sm text-[var(--color-success)]" role="status">
                  {message ?? 'Calibrated. Throws now aim at your model’s face.'}
                </p>
              )}
              {step === 'failed' && (
                <p className="text-sm text-[var(--color-danger)]" role="alert">
                  {message ?? 'Calibration didn’t work. Try again.'}
                </p>
              )}
              <ol className="flex list-decimal flex-col gap-1 pl-5 text-sm text-[var(--color-fg-muted)]">
                <li>Your model shrinks; drag its face onto the cross and press Next.</li>
                <li>It grows; do the same again.</li>
              </ol>
              <div className="flex flex-wrap items-center gap-2">
                <button
                  type="button"
                  disabled={sending || waiting !== null || problem !== null}
                  onClick={() => calibrate('start')}
                  className={buttonClass('primary')}
                >
                  {waiting?.step === 'start' ? (
                    <Loader2 className="h-4 w-4 animate-spin" />
                  ) : (
                    <Crosshair className="h-4 w-4" aria-hidden />
                  )}
                  {step === 'done' || step === 'failed' || status?.calibrated
                    ? 'Calibrate again'
                    : 'Start calibration'}
                </button>
                {problem && <span className="text-xs text-[var(--color-fg-muted)]">{problem}</span>}
              </div>
            </div>
          )}
          {waiting && (
            <p className="text-xs text-[var(--color-fg-muted)]" role="status">
              Waiting for the overlay…
            </p>
          )}
          {calibrateError && (
            <p className="text-xs text-[var(--color-danger)]" role="alert">
              {calibrateError}
            </p>
          )}

          <div className="flex flex-col gap-2 border-t border-[var(--color-line)] pt-4">
            <p className="text-sm font-medium text-[var(--color-fg-secondary)]">
              Calibrated models
            </p>
            {models.length === 0 ? (
              <p className="text-sm text-[var(--color-fg-muted)]">None yet.</p>
            ) : (
              models.map((model) => (
                <div
                  key={model.modelId}
                  className="flex items-center gap-2 rounded-lg border border-[var(--color-line)] bg-[var(--color-surface-sunken)] px-3 py-2"
                >
                  <div className="min-w-0 flex-1">
                    <p className="flex flex-wrap items-center gap-1.5 text-sm text-[var(--color-fg)]">
                      <span className="truncate">{model.modelName}</span>
                      {model.modelId === loadedId && <Badge tone="purple">loaded now</Badge>}
                    </p>
                    <p className="text-xs text-[var(--color-fg-muted)]" suppressHydrationWarning>
                      Calibrated {new Date(model.updatedAt).toLocaleDateString()}
                    </p>
                  </div>
                  <button
                    type="button"
                    disabled={forgetting === model.modelId}
                    onClick={() => forget(model)}
                    aria-label={`Forget the calibration for ${model.modelName}`}
                    className="inline-flex min-h-11 items-center gap-1 rounded-md px-2 py-1 text-xs sm:min-h-0 text-[var(--color-fg-muted)] hover:text-[var(--color-danger)] disabled:opacity-50"
                  >
                    {forgetting === model.modelId ? (
                      <Loader2 className="h-3.5 w-3.5 animate-spin" />
                    ) : (
                      <Trash2 className="h-3.5 w-3.5" />
                    )}
                    Forget
                  </button>
                </div>
              ))
            )}
            {forgetError && (
              <p className="text-xs text-[var(--color-danger)]" role="alert">
                {forgetError}
              </p>
            )}
          </div>
        </GlassCard>
      )}
    </>
  );
}
