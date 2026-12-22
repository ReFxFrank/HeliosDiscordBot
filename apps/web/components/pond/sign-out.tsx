'use client';

import { useTransition } from 'react';
import { useRouter } from 'next/navigation';
import { LogOut } from 'lucide-react';
import { signOutViewer } from '../../lib/viewer-actions';

/** Signs the viewer out of the Twitch sign-in (a server action, so a POST with Next's Origin check). */
export function SignOut({
  className = 'plain',
  icon = true,
}: {
  className?: string;
  icon?: boolean;
}) {
  const router = useRouter();
  const [pending, start] = useTransition();
  return (
    <button
      type="button"
      className={className}
      disabled={pending}
      onClick={() =>
        start(async () => {
          await signOutViewer();
          router.refresh();
        })
      }
    >
      {icon && <LogOut aria-hidden className="i" size={17} />}
      {pending ? 'Signing out…' : 'Sign out'}
    </button>
  );
}
