'use client';

import { useState, useTransition } from 'react';
import { useRouter } from 'next/navigation';
import { RotateCcw } from 'lucide-react';
import { resetOverlayLinkAction } from '../../lib/overlay-link-actions';
import { overlayResetConfirmText, type ResettableOverlay } from '../../lib/overlay-links';
import { CopyField } from './ui';

/**
 * "Reset link": makes a new secret OBS link for an overlay after asking, so a
 * link that leaked (on stream, in a screenshot) stops working. The page then
 * reloads to show the new link.
 */
export function OverlayLinkReset({
  guildId,
  purpose,
  label = 'Reset link',
}: {
  guildId: string;
  purpose: ResettableOverlay;
  label?: string;
}) {
  const router = useRouter();
  const [pending, startTransition] = useTransition();
  const [message, setMessage] = useState<{ ok: boolean; text: string } | null>(null);

  const reset = () => {
    if (!window.confirm(overlayResetConfirmText(purpose))) return;
    startTransition(async () => {
      try {
        const result = await resetOverlayLinkAction(guildId, purpose);
        if (!result.ok) {
          setMessage({ ok: false, text: result.error ?? 'The link couldn’t be reset.' });
          return;
        }
        setMessage({ ok: true, text: 'New link made. Paste it into OBS.' });
        router.refresh();
      } catch {
        setMessage({ ok: false, text: 'The link couldn’t be reset. Try again.' });
      }
    });
  };

  return (
    <div className="flex flex-wrap items-center gap-3">
      <button
        type="button"
        onClick={reset}
        disabled={pending}
        className="inline-flex items-center gap-1.5 rounded-lg border border-white/10 px-3 py-1.5 text-xs text-white/60 hover:border-red-400/40 hover:text-red-200 disabled:opacity-50"
      >
        <RotateCcw className="h-3.5 w-3.5" aria-hidden />
        {pending ? 'Resetting…' : label}
      </button>
      {message && (
        <span className={`text-xs ${message.ok ? 'text-emerald-300/80' : 'text-red-300/90'}`}>
          {message.text}
        </span>
      )}
    </div>
  );
}

/** A secret OBS link with Copy and Reset link. */
export function OverlayLinkField({
  guildId,
  purpose,
  label,
  value,
  hint,
}: {
  guildId: string;
  purpose: ResettableOverlay;
  label: string;
  value: string;
  hint: string;
}) {
  return (
    <div className="flex flex-col gap-2">
      <CopyField label={label} value={value} hint={hint} />
      <OverlayLinkReset guildId={guildId} purpose={purpose} />
    </div>
  );
}
