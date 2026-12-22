import Link from 'next/link';
import { redirect } from 'next/navigation';
import { auth } from '../../auth';
import { NightPage } from '../../components/dash/night-page';
import { Face } from '../../components/ui/face';
import { GlassCard } from '../../components/ui/glass-card';
import { SignOutButton } from '../../components/auth-buttons';

export const dynamic = 'force-dynamic';

export default async function AccountPage() {
  const session = await auth();
  if (!session?.user?.id) redirect('/servers');

  return (
    <NightPage narrow>
      <Link
        href="/servers"
        className="text-sm text-[var(--color-fg-muted)] hover:text-[var(--color-fg)]"
      >
        ← Back to servers
      </Link>
      <h1 className="n-h1">Account</h1>
      <GlassCard className="flex flex-col gap-4 p-5">
        <div className="flex items-center gap-3">
          <Face
            name={session.user.name ?? 'Discord user'}
            image={session.user.image}
            size={48}
            className="rounded-full"
          />
          <div>
            <p className="font-medium text-[var(--color-fg)]">
              {session.user.name ?? 'Discord user'}
            </p>
            <p className="font-mono text-xs text-[var(--color-fg-subtle)]">{session.user.id}</p>
          </div>
        </div>
        {session.error && (
          <p className="rounded-lg bg-[var(--color-warning)]/10 px-3 py-2 text-xs text-[var(--color-warning)]">
            Your Discord session needs refreshing — sign out and back in.
          </p>
        )}
        <SignOutButton />
      </GlassCard>
    </NightPage>
  );
}
