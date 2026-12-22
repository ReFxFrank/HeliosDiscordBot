'use client';

import { useEffect, useRef, useState, type ReactNode } from 'react';
import { copyText } from '../copy-text';
import { pond, useScene } from '../pond';

/**
 * The Minecraft section around its server-rendered words: the frog on the
 * island hops about, and catches the address when somebody copies it.
 */
export function Island({ children }: { children: ReactNode }) {
  const ref = useScene<HTMLDivElement>((s) => {
    const frog = s.frog('.isle-frog');
    if (frog) s.every(frog.el, [2.5, 5], () => frog.hop({ h: 46, dur: 0.44 }));
  }, []);
  return (
    <div className="d-wrap mc" ref={ref}>
      {children}
    </div>
  );
}

/** The server's address with its Copy button. The address stays plain text that can be selected. */
export function Address({ address }: { address: string }) {
  const [said, setSaid] = useState<'copied' | 'failed' | null>(null);
  const button = useRef<HTMLButtonElement>(null);
  const undo = useRef<ReturnType<typeof setTimeout>>(undefined);
  useEffect(() => () => clearTimeout(undo.current), []);

  const copy = async () => {
    const ok = await copyText(address);
    const say = () => {
      setSaid(ok ? 'copied' : 'failed');
      clearTimeout(undo.current);
      undo.current = setTimeout(() => setSaid(null), 3000);
    };
    const root = button.current?.closest('.mc') ?? null;
    if (ok)
      pond.snap(root, root?.querySelector('.isle-frog') ?? null, button.current, { done: say });
    else say();
  };

  return (
    <div className="addr-box">
      <div className="addr">
        <span className="cut">{address}</span>
        <button type="button" ref={button} className="d-btn d-btn-sm" onClick={copy}>
          {said === 'copied' ? 'Copied!' : 'Copy'}
          <span className="sr"> the server address</span>
        </button>
      </div>
      <p className="d-note" role="status">
        {said === 'copied' && <span className="sr">Address copied.</span>}
        {said === 'failed' && 'Copying didn’t work here. Select the address and copy it yourself.'}
      </p>
    </div>
  );
}
