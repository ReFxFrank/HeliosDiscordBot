'use client';

import { Fragment, useEffect, useRef, useState } from 'react';
import { copyText } from '../copy-text';
import { pond } from '../pond';

/**
 * The server address with a Copy button. The address is plain, selectable
 * text in the server's HTML, so it works without JavaScript; a dot may wrap
 * to the next line on a narrow phone, never the middle of a word.
 */
export function CopyAddress({ address }: { address: string }) {
  const [state, setState] = useState<'idle' | 'copied' | 'failed'>('idle');
  const timer = useRef<ReturnType<typeof setTimeout> | undefined>(undefined);
  const code = useRef<HTMLElement>(null);

  useEffect(() => () => clearTimeout(timer.current), []);

  async function copy(button: HTMLButtonElement) {
    const ok = await copyText(address);
    // Empty the live region first, so a second copy is announced again.
    clearTimeout(timer.current);
    setState('idle');
    const say = () => {
      timer.current = setTimeout(() => {
        setState(ok ? 'copied' : 'failed');
        timer.current = setTimeout(() => setState('idle'), ok ? 2600 : 6000);
      }, 50);
    };
    if (!ok) {
      // Selected for them, so their own copy keys work straight away.
      if (code.current) getSelection()?.selectAllChildren(code.current);
      say();
      return;
    }
    const section = button.closest('section');
    pond.snap(section, section?.querySelector('.isle-frog') ?? null, button, { done: say });
  }

  return (
    <div className="mc-address">
      <div className="mc-addr">
        <code ref={code}>
          {address.split('.').map((part, i) => (
            <Fragment key={i}>
              {i > 0 && (
                <>
                  <wbr />.
                </>
              )}
              {part}
            </Fragment>
          ))}
        </code>
        <button
          type="button"
          className="d-btn d-btn-sm"
          onClick={(event) => void copy(event.currentTarget)}
        >
          {state === 'copied' ? 'Copied!' : 'Copy'}
          <span className="sr"> server address</span>
        </button>
      </div>
      <p className={state === 'failed' ? 'mc-copy-no' : 'sr'} role="status">
        {state === 'copied'
          ? 'Copied!'
          : state === 'failed'
            ? 'Couldn’t copy. Select the address and copy it yourself.'
            : ''}
      </p>
    </div>
  );
}
