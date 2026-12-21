'use client';

import { useEffect, useId, useRef, useState } from 'react';

/** Copy text without the async Clipboard API (older browsers, http, iframes). */
function legacyCopy(text: string): boolean {
  const area = document.createElement('textarea');
  area.value = text;
  area.setAttribute('readonly', '');
  area.style.position = 'fixed';
  area.style.top = '0';
  area.style.left = '0';
  area.style.opacity = '0';
  document.body.appendChild(area);
  area.select();
  let ok = false;
  try {
    ok = document.execCommand('copy');
  } catch {
    ok = false;
  }
  area.remove();
  return ok;
}

/**
 * The server address with a Copy button. The address itself is plain,
 * selectable text in the server's HTML, so it works before (and without)
 * JavaScript; the button announces "Copied!" through a polite live region.
 */
export function CopyAddress({ address, className }: { address: string; className?: string }) {
  const [state, setState] = useState<'idle' | 'copied' | 'failed'>('idle');
  const timer = useRef<ReturnType<typeof setTimeout> | undefined>(undefined);
  const addressId = useId();

  useEffect(() => () => clearTimeout(timer.current), []);

  async function copy() {
    let ok = false;
    try {
      if (navigator.clipboard?.writeText) {
        await navigator.clipboard.writeText(address);
        ok = true;
      }
    } catch {
      ok = false;
    }
    if (!ok) ok = legacyCopy(address);
    // Empty the live region first: a second copy while "Copied!" still shows
    // would otherwise change nothing, and screen readers wouldn't announce it.
    setState('idle');
    clearTimeout(timer.current);
    timer.current = setTimeout(() => {
      setState(ok ? 'copied' : 'failed');
      timer.current = setTimeout(() => setState('idle'), 3000);
    }, 50);
  }

  return (
    <div className={`hp-mc-address${className ? ` ${className}` : ''}`}>
      <span className="hp-mc-address-label">Server address</span>
      <div className="hp-mc-address-row">
        <code className="hp-mc-address-value" id={addressId}>
          {address}
        </code>
        <button type="button" className="hp-mc-copy" onClick={copy} aria-describedby={addressId}>
          {/* The label stays put; "Copied!" is said once, by the status line below. */}
          Copy
          <span className="sr-only"> server address</span>
        </button>
      </div>
      <p className="hp-mc-copy-status" role="status" aria-live="polite">
        {state === 'copied'
          ? 'Copied!'
          : state === 'failed'
            ? 'Couldn’t copy. Select the address and copy it yourself.'
            : ''}
      </p>
    </div>
  );
}
