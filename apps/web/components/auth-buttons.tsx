import { LogOut } from 'lucide-react';
import { signIn, signOut } from '../auth';
import { buttonClass } from './ui/button';
import { cn } from '../lib/utils';

export function LoginButton({ className }: { className?: string }) {
  return (
    <form
      action={async () => {
        'use server';
        await signIn('discord', { redirectTo: '/servers' });
      }}
    >
      <button type="submit" className={className ?? buttonClass('primary', 'md', 'h-10 px-5')}>
        Continue with Discord
      </button>
    </form>
  );
}

/** Quiet sign-out button. `compact` shows just the icon (tight headers). */
export function SignOutButton({ compact = false }: { compact?: boolean } = {}) {
  return (
    <form
      // Never flex-shrinks: in tight headers the server switcher truncates
      // instead — a squeezed form makes the button overflow onto neighbors.
      className="shrink-0"
      action={async () => {
        'use server';
        await signOut({ redirectTo: '/servers' });
      }}
    >
      <button
        type="submit"
        title="Sign out"
        aria-label={compact ? 'Sign out' : undefined}
        className={cn(
          buttonClass('ghost', 'sm'),
          'hover:text-[var(--color-danger)]',
          compact && 'w-8 px-0',
        )}
      >
        <LogOut className="h-4 w-4" />
        {!compact && 'Sign out'}
      </button>
    </form>
  );
}
