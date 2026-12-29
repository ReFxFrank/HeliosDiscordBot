'use client';

import { useRef, useState } from 'react';
import type { McActionResult, McRequestInput } from '../../lib/minecraft-control';

export type Send = (request: McRequestInput) => Promise<McActionResult>;

export const ADMINS_ONLY = 'Only the owner and the people they chose can do this.';

/**
 * How long a button without a dialog repeats its last try after a lost answer.
 * By then that try has ended one way or another, so a press is a new one.
 */
export const SAME_TRY_MS = 2 * 60_000;

/**
 * Whether the website looked this press up. The other answers come before
 * that, so an earlier try with the same id may still have got through.
 */
export const isSettled = (result: McActionResult) =>
  result.ok || !['error', 'rate_limited', 'signin', 'forbidden'].includes(result.reason);

/**
 * A button without a dialog. Its id stays the same until there's an answer
 * from the server, so a second press after a lost answer can't do it twice.
 */
export function usePress(send: Send, onError: (text: string) => void) {
  const [busy, setBusy] = useState<string | null>(null);
  const tries = useRef(new Map<string, { id: string; at: number }>());
  const run = (name: string, request: (id: string) => McRequestInput) => {
    if (busy) return;
    const last = tries.current.get(name);
    const id = last && Date.now() - last.at < SAME_TRY_MS ? last.id : crypto.randomUUID();
    tries.current.set(name, { id, at: Date.now() });
    setBusy(name);
    void send(request(id)).then((result) => {
      setBusy(null);
      if (isSettled(result)) tries.current.delete(name);
      if (!result.ok) onError(result.message);
    });
  };
  return { busy: busy !== null, doing: busy, run };
}
