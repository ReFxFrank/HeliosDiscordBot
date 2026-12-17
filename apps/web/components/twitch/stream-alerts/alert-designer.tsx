'use client';

import { useEffect, useRef, useState, type ReactNode } from 'react';
import { X } from 'lucide-react';
import { STREAM_ALERT_NAME_MAX, type StreamAlert } from '@refx/shared';
import { Field, inputClass } from '../../ui/form';
import { Switch } from '../../ui/switch';
import { buttonClass } from '../../ui/button';
import { DesignFields, FormSection } from './design-fields';
import { AlertPreview, mergeVars } from './preview-canvas';
import { AlertTestButton } from './test-buttons';
import { TriggerFields } from './trigger-fields';
import { alertNameHint, nameForTrigger, sampleVars, varsForTrigger } from './stream-alerts-form';

/** What Tab can reach inside the drawer. */
const FOCUSABLE =
  'a[href], button:not([disabled]), input:not([disabled]), select:not([disabled]), textarea:not([disabled]), [tabindex]:not([tabindex="-1"])';

/**
 * The alert designer: a full-width drawer with the form on the left and the
 * live preview on the right. Edits go straight into the page's settings, so
 * the save bar at the bottom saves them with everything else. Tab stays
 * inside it while it's open, and focus goes back where it was on close.
 */
export function AlertDesigner({
  guildId,
  alert,
  count,
  masterVolume,
  saveBar,
  onChange,
  onClose,
}: {
  guildId: string;
  alert: StreamAlert;
  /** A dashboard goal's count now, when known. */
  count: number | null;
  masterVolume: number;
  /** The page's save bar, repeated at the foot of the drawer. */
  saveBar: ReactNode;
  onChange: (next: StreamAlert) => void;
  onClose: () => void;
}) {
  const closeRef = useRef<HTMLButtonElement>(null);
  const dialogRef = useRef<HTMLDivElement>(null);
  const [typed, setTyped] = useState<Record<string, string>>({});
  const latestClose = useRef(onClose);
  latestClose.current = onClose;

  useEffect(() => {
    const opener = document.activeElement instanceof HTMLElement ? document.activeElement : null;
    closeRef.current?.focus();
    const onKey = (event: KeyboardEvent) => {
      if (event.key === 'Escape') {
        latestClose.current();
        return;
      }
      if (event.key !== 'Tab') return;
      // Keep Tab inside the drawer: the page behind it is covered.
      const dialog = dialogRef.current;
      if (!dialog) return;
      const items = Array.from(dialog.querySelectorAll<HTMLElement>(FOCUSABLE)).filter(
        (el) => el.offsetParent !== null || el === document.activeElement,
      );
      const first = items[0];
      const last = items[items.length - 1];
      if (!first || !last) return;
      const active = document.activeElement;
      const inside = active instanceof Node && dialog.contains(active);
      if (event.shiftKey && (active === first || !inside)) {
        event.preventDefault();
        last.focus();
      } else if (!event.shiftKey && (active === last || !inside)) {
        event.preventDefault();
        first.focus();
      }
    };
    document.addEventListener('keydown', onKey);
    const overflow = document.body.style.overflow;
    document.body.style.overflow = 'hidden';
    return () => {
      document.removeEventListener('keydown', onKey);
      document.body.style.overflow = overflow;
      // Back to the button that opened it (Edit, or a new alert's add button).
      if (opener?.isConnected) opener.focus();
    };
  }, []);

  const set = (change: Partial<StreamAlert>) => onChange({ ...alert, ...change });

  return (
    <div
      ref={dialogRef}
      className="fixed inset-0 z-50 flex flex-col bg-black/60"
      role="dialog"
      aria-modal="true"
      aria-label={`Edit ${alert.name || 'alert'}`}
    >
      <div className="mt-auto flex max-h-[96vh] min-h-0 flex-1 flex-col border-t border-[var(--color-line)] bg-[var(--color-base-elevated)] sm:mt-[2vh] sm:rounded-t-2xl">
        <div className="flex flex-wrap items-center gap-3 border-b border-[var(--color-line)] px-5 py-3">
          <div className="min-w-0 flex-1">
            <Field label="Alert name" hint={alertNameHint(alert.trigger)}>
              <input
                className={`${inputClass} max-w-md`}
                value={alert.name}
                maxLength={STREAM_ALERT_NAME_MAX}
                placeholder="A name for this alert"
                onChange={(e) => set({ name: e.target.value })}
              />
            </Field>
          </div>
          <span className="flex items-center gap-2 text-sm text-[var(--color-fg-muted)]">
            <Switch
              checked={alert.enabled}
              onChange={(enabled) => set({ enabled })}
              label="Alert on"
            />
            {alert.enabled ? 'On' : 'Off'}
          </span>
          <button
            ref={closeRef}
            type="button"
            onClick={onClose}
            className={buttonClass('secondary', 'sm')}
            aria-label="Close the designer"
          >
            <X className="h-4 w-4" aria-hidden /> Done
          </button>
        </div>

        <div className="grid min-h-0 flex-1 overflow-y-auto lg:grid-cols-[minmax(0,1fr)_minmax(0,1.15fr)] lg:overflow-hidden">
          <div className="flex min-w-0 flex-col gap-5 p-5 lg:overflow-y-auto">
            <FormSection title="When it plays">
              <TriggerFields
                trigger={alert.trigger}
                count={count}
                onChange={(trigger) =>
                  set({ trigger, name: nameForTrigger(alert.name, alert.trigger, trigger) })
                }
              />
            </FormSection>
            <DesignFields
              guildId={guildId}
              design={alert.design}
              vars={varsForTrigger(alert.trigger)}
              masterVolume={masterVolume}
              onChange={(design) => set({ design })}
            />
          </div>
          <div className="flex min-w-0 flex-col gap-4 border-t border-[var(--color-line)] p-5 lg:overflow-y-auto lg:border-t-0 lg:border-l">
            <AlertPreview
              design={alert.design}
              trigger={alert.trigger}
              name={alert.name}
              masterVolume={masterVolume}
              typed={typed}
              onTyped={setTyped}
              onPosition={(change) =>
                set({
                  design: { ...alert.design, position: { ...alert.design.position, ...change } },
                })
              }
            />
            <div className="flex flex-col gap-1.5">
              <AlertTestButton
                guildId={guildId}
                alert={alert}
                vars={mergeVars(sampleVars(alert.trigger, alert.name), typed)}
              />
              <p className="text-xs text-[var(--color-fg-muted)]">
                Sends the alert as it is here, saved or not, with the sample values above. It plays
                even while alerts are switched off.
              </p>
            </div>
          </div>
        </div>

        <div className="border-t border-[var(--color-line)] px-5 py-3">{saveBar}</div>
      </div>
    </div>
  );
}
