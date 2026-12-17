import Link from 'next/link';
import { redirect } from 'next/navigation';
import { ArrowRight, Plus } from 'lucide-react';
import { prisma } from '@refx/database';
import { BRAND } from '@refx/shared';
import { auth } from '../../auth';
import { getManageableGuilds } from '../../lib/auth-guards';
import { guildIconUrl, type ManageableGuild } from '../../lib/discord';
import { botInviteUrl } from '../../lib/invite';
import { LoginButton } from '../../components/auth-buttons';
import { GlassCard } from '../../components/ui/glass-card';
import { BrandMark } from '../../components/ui/brand-mark';
import { PageHeader } from '../../components/ui/page-header';
import { EmptyState } from '../../components/ui/empty-state';
import { buttonClass } from '../../components/ui/button';
import { dashboardHref, safeDashboardReturnPath } from '../../lib/dashboard-paths';

export const dynamic = 'force-dynamic';

export default async function ServersPage({
  searchParams,
}: {
  searchParams: Promise<{ stale?: string; next?: string | string[] }>;
}) {
  const { stale, next } = await searchParams;
  // A dashboard page that sent a signed-out visitor here (?next=/dashboard/…),
  // to open again once they are signed in. Anything else is ignored.
  const returnTo = safeDashboardReturnPath(typeof next === 'string' ? next : null);
  const session = await auth();
  if (!session?.user?.id) {
    return (
      <main className="mx-auto flex min-h-screen max-w-md flex-col items-center justify-center gap-6 px-6 text-center">
        <BrandMark size={64} rounded="rounded-2xl" />
        <div>
          <p className="text-xs font-medium text-[var(--color-accent)]">
            {BRAND.community}
          </p>
          <h1 className="mt-2 text-2xl font-semibold text-[var(--color-fg)]">{BRAND.name} Dashboard</h1>
          <p className="mt-2 text-sm text-[var(--color-fg-muted)]">Sign in with Discord to manage the bot.</p>
        </div>
        <LoginButton redirectTo={returnTo ?? undefined} />
      </main>
    );
  }

  if (returnTo) redirect(returnTo);

  const guilds = getManageableGuilds(session);
  const ids = guilds.map((g) => g.id);
  const present = ids.length
    ? await prisma.guild.findMany({
        // leftAt set = the bot was kicked; the row is retained for a re-invite
        // but the server belongs under "Add ReFx Assistant", not "Configure".
        where: { id: { in: ids }, leftAt: null },
        select: { id: true, memberCount: true },
      })
    : [];
  const memberCounts = new Map(present.map((p) => [p.id, p.memberCount]));
  const clientId = process.env.DISCORD_CLIENT_ID ?? '';

  const configurable = guilds.filter((g) => memberCounts.has(g.id));
  const invitable = guilds.filter((g) => !memberCounts.has(g.id));

  // Single-community bot: when there is exactly one server to configure, skip
  // the picker. Not after a stale-session bounce, which would just loop back.
  if (!stale && configurable.length === 1 && configurable[0]) {
    redirect(dashboardHref(configurable[0].id));
  }

  return (
    <main className="px-6 py-12">
      <PageHeader
        className="mb-8"
        title="Your servers"
        description="Servers where you have Manage Server."
        actions={
          <Link href="/account" className={buttonClass('ghost')}>
            {session.user.name ?? 'Account'}
          </Link>
        }
      />

      {stale && (
        <GlassCard className="mb-6 border-[var(--color-warning)]/35 p-4">
          <p className="text-sm text-[var(--color-warning)]">
            We couldn&rsquo;t verify your servers with Discord just now — that click didn&rsquo;t go
            through. Try again in a few seconds; if it keeps happening, sign out and back in.
          </p>
        </GlassCard>
      )}

      {guilds.length === 0 ? (
        <GlassCard>
          <EmptyState
            title="No servers found where you can manage settings"
            description={`You need the Manage Server permission on a server to configure ${BRAND.name} there.`}
          />
        </GlassCard>
      ) : (
        <div className="flex flex-col gap-10">
          {configurable.length > 0 && (
            <Section title="Configure">
              {configurable.map((g) => (
                <GuildRow
                  key={g.id}
                  guild={g}
                  memberCount={memberCounts.get(g.id) ?? null}
                  href={dashboardHref(g.id)}
                  cta="Configure"
                />
              ))}
            </Section>
          )}
          {invitable.length > 0 && (
            <Section title={`Add ${BRAND.name}`}>
              {invitable.map((g) => (
                <GuildRow
                  key={g.id}
                  guild={g}
                  memberCount={null}
                  href={botInviteUrl(clientId)}
                  cta="Invite"
                  external
                />
              ))}
            </Section>
          )}
        </div>
      )}
    </main>
  );
}

function Section({ title, children }: { title: string; children: React.ReactNode }) {
  return (
    <section>
      <h2 className="mb-3 text-xs font-medium text-[var(--color-fg-subtle)]">
        {title}
      </h2>
      <div className="grid gap-3 sm:grid-cols-2">{children}</div>
    </section>
  );
}

function GuildRow({
  guild,
  memberCount,
  href,
  cta,
  external,
}: {
  guild: ManageableGuild;
  memberCount: number | null;
  href: string;
  cta: string;
  external?: boolean;
}) {
  const icon = guildIconUrl(guild.id, guild.icon);
  const inner = (
    <GlassCard className="flex items-center gap-3 p-3 transition-colors hover:border-[var(--color-line-strong)] hover:bg-[var(--color-surface-raised)]">
      {icon ? (
        <img src={icon} alt="" className="h-10 w-10 rounded-xl" />
      ) : (
        <span className="flex h-10 w-10 items-center justify-center rounded-xl bg-[var(--color-surface-raised)] text-sm font-semibold text-[var(--color-fg-muted)]">
          {guild.name.slice(0, 2).toUpperCase()}
        </span>
      )}
      <div className="min-w-0 flex-1">
        <p className="truncate font-medium text-[var(--color-fg)]">{guild.name}</p>
        {memberCount !== null && (
          <p className="font-mono text-xs text-[var(--color-fg-subtle)]">{memberCount.toLocaleString()} members</p>
        )}
      </div>
      <span className="inline-flex items-center gap-1 text-sm font-medium text-[var(--color-accent)]">
        {cta === 'Invite' ? <Plus className="h-4 w-4" /> : null}
        {cta}
        {cta !== 'Invite' && <ArrowRight className="h-4 w-4" />}
      </span>
    </GlassCard>
  );

  return external ? (
    <a href={href} target="_blank" rel="noopener noreferrer">
      {inner}
    </a>
  ) : (
    <Link href={href} prefetch={false}>{inner}</Link>
  );
}
