'use client';

import { useEffect, useRef, useTransition } from 'react';
import { useRouter } from 'next/navigation';

/** A retry this recent means the button is back because the page failed again. */
const AGAIN_MS = 15_000;
let triedAt = 0;

/**
 * The retry of an error boundary: ask the server again, then re-render the
 * page that failed. reset() alone would only show the same failed answer.
 */
export function useRetry(reset: () => void) {
  const router = useRouter();
  const [retrying, start] = useTransition();
  const retry = () => {
    triedAt = Date.now();
    start(() => {
      router.refresh();
      reset();
    });
  };
  return { retrying, retry };
}

/** aria-disabled rather than disabled, so the keyboard stays on the button meanwhile. */
export function TryAgain({ retrying, onRetry }: { retrying: boolean; onRetry: () => void }) {
  const button = useRef<HTMLButtonElement>(null);
  // Failed again and the page was drawn anew: give the keyboard its place back.
  useEffect(() => {
    if (Date.now() - triedAt < AGAIN_MS && document.activeElement === document.body) {
      button.current?.focus({ preventScroll: true });
    }
  }, []);
  return (
    <button
      ref={button}
      type="button"
      className="d-btn tr-go"
      aria-disabled={retrying}
      onClick={() => {
        if (!retrying) onRetry();
      }}
    >
      {retrying ? 'Trying again…' : 'Try again'}
    </button>
  );
}
