'use client';

import { useTransition } from 'react';
import { useRouter } from 'next/navigation';
import { LogOut } from 'lucide-react';
import { signOutViewer } from '../../../lib/viewer-actions';

/** Signs the viewer out of the rewards site (a server action, so a POST with Next's Origin check). */
export function SignOutButton() {
  const router = useRouter();
  const [pending, start] = useTransition();
  return (
    <button
      type="button"
      className="trw-link-button"
      disabled={pending}
      onClick={() =>
        start(async () => {
          await signOutViewer();
          router.refresh();
        })
      }
    >
      <LogOut aria-hidden className="trw-icon" />
      {pending ? 'Signing out…' : 'Sign out'}
    </button>
  );
}
