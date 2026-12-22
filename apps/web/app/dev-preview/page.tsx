import type { Metadata } from 'next';
import { notFound } from 'next/navigation';
import { MODULE_META } from '../../lib/modules';
import { DashboardShell } from '../../components/dashboard-shell';
import { OverviewView, type OverviewCase } from '../../components/overview-view';
import { Card } from '../../components/ui/glass-card';
import { Badge } from '../../components/ui/badge';
import { Button } from '../../components/ui/button';
import { EmptyState } from '../../components/ui/empty-state';
import { BrandMark, LilyPadMark } from '../../components/ui/brand-mark';
import { SampleForm } from './sample-form';

/**
 * DEV ONLY: the real dashboard shell and Overview rendered with static mock
 * data, so the look can be checked and screenshotted without Discord sign-in,
 * a database or Redis. Unreachable unless DASHBOARD_PREVIEW=1 in a non-
 * production server (start it with `node apps/web/scripts/dev-preview.mjs`).
 *
 * Query options: ?sidebar=twitch (Twitch side of the nav), ?setup=1 (show the
 * quick-setup card), ?empty=1 (no moderation cases).
 */
export const dynamic = 'force-dynamic';
export const metadata: Metadata = { title: 'Dashboard preview' };

const GUILD_ID = '100000000000000001';

const GUILDS = [
  { id: GUILD_ID, name: 'Ribbit Retreat', icon: null },
  { id: '100000000000000002', name: 'Tadpole Testing', icon: null },
  { id: '100000000000000003', name: 'Night Owls', icon: null },
];

const ON = new Set([
  'MODERATION',
  'AUTOMOD',
  'LOGGING',
  'WELCOME',
  'AUTOROLE',
  'LEVELING',
  'TICKETS',
  'SOCIAL',
  'VERIFICATION',
  'STARBOARD',
]);

function daysAgo(days: number): Date {
  return new Date(Date.UTC(2026, 11, 15 - days, 18, 30));
}

const CASES: OverviewCase[] = [
  { caseNumber: 128, type: 'WARN', targetId: '200000000000000128', createdAt: daysAgo(0) },
  { caseNumber: 127, type: 'TIMEOUT', targetId: '200000000000000127', createdAt: daysAgo(1) },
  { caseNumber: 126, type: 'BAN', targetId: '200000000000000126', createdAt: daysAgo(3) },
  { caseNumber: 125, type: 'KICK', targetId: '200000000000000125', createdAt: daysAgo(4) },
  { caseNumber: 124, type: 'WARN', targetId: '200000000000000124', createdAt: daysAgo(6) },
];

export default async function DevPreviewPage({
  searchParams,
}: {
  searchParams: Promise<Record<string, string | string[] | undefined>>;
}) {
  if (process.env.DASHBOARD_PREVIEW !== '1' || process.env.NODE_ENV === 'production') notFound();

  const query = await searchParams;
  const twitch = query.sidebar === 'twitch';
  const empty = query.empty === '1';

  const enabled: Record<string, boolean> = Object.fromEntries(
    MODULE_META.map((meta) => [meta.module, ON.has(meta.module)]),
  );
  const enabledCount = MODULE_META.filter((meta) => ON.has(meta.module)).length;

  return (
    <DashboardShell
      guildId={GUILD_ID}
      current={{ name: 'Ribbit Retreat', icon: null }}
      guilds={GUILDS}
      globallyOff={new Set()}
      mode={twitch ? 'twitch' : 'discord'}
      status={{
        chat: { on: true },
        liveSince: Date.now() - 7_384_000,
        live: true,
        obs: { on: true, text: 'OBS' },
        vts: { on: false, text: 'VTube Studio is closed' },
        waiting: { tts: 2, orders: 3 },
      }}
      user={{ name: 'thesleepyfroggo', image: null }}
      activeHref={twitch ? `/servers/${GUILD_ID}/twitch` : `/servers/${GUILD_ID}`}
    >
      <div className="flex flex-col gap-12">
        <OverviewView
          guildId={GUILD_ID}
          guildName="Ribbit Retreat"
          memberCount={1284}
          enabled={enabled}
          disabledModules={[]}
          enabledCount={enabledCount}
          moduleTotal={MODULE_META.length}
          caseCount={empty ? 0 : 128}
          recentCases={empty ? [] : CASES}
          showQuickSetup={query.setup === '1'}
        />

        <section className="flex flex-col gap-2" aria-label="Stream Alerts previews">
          <h2 className="text-base font-semibold text-[var(--color-fg)]">Stream Alerts</h2>
          <p className="text-sm text-[var(--color-fg-muted)]">
            <a className="text-[var(--color-accent)]" href="/dev-preview/stream-alerts">
              The overlay’s alerts and raid party
            </a>{' '}
            and{' '}
            <a className="text-[var(--color-accent)]" href="/dev-preview/stream-alerts-dashboard">
              the dashboard page
            </a>
            .
          </p>
        </section>

        <section className="flex flex-col gap-4" aria-label="Components">
          <div>
            <h2 className="text-base font-semibold text-[var(--color-fg)]">Components</h2>
            <p className="text-sm text-[var(--color-fg-muted)]">
              The primitives every page is built from (preview only).
            </p>
          </div>

          <div className="grid gap-4 xl:grid-cols-[minmax(0,3fr)_minmax(0,2fr)]">
            <div className="max-w-3xl">
              <SampleForm />
            </div>

            <div className="flex flex-col gap-4">
              <Card className="flex flex-col gap-4 p-5">
                <h3 className="text-sm font-semibold text-[var(--color-fg)]">Buttons</h3>
                <div className="flex flex-wrap gap-2">
                  <Button>Primary</Button>
                  <Button variant="secondary">Secondary</Button>
                  <Button variant="ghost">Ghost</Button>
                  <Button variant="danger">Danger</Button>
                  <Button disabled>Disabled</Button>
                </div>
                <div className="flex flex-wrap gap-2">
                  <Button size="sm">Small</Button>
                  <Button size="sm" variant="secondary">
                    Small secondary
                  </Button>
                </div>
                <h3 className="pt-2 text-sm font-semibold text-[var(--color-fg)]">Badges</h3>
                <div className="flex flex-wrap gap-2">
                  <Badge>Neutral</Badge>
                  <Badge tone="accent" dot>
                    Live
                  </Badge>
                  <Badge tone="success">Success</Badge>
                  <Badge tone="warning">Warning</Badge>
                  <Badge tone="danger">Danger</Badge>
                  <Badge tone="info">Info</Badge>
                </div>
                <h3 className="pt-2 text-sm font-semibold text-[var(--color-fg)]">Text</h3>
                <div className="flex flex-col gap-1">
                  <p className="text-sm text-[var(--color-fg)]">
                    Primary text: headings and values
                  </p>
                  <p className="text-sm text-[var(--color-fg-secondary)]">Secondary: body copy</p>
                  <p className="text-sm text-[var(--color-fg-muted)]">
                    Muted: descriptions, labels
                  </p>
                  <p className="text-xs text-[var(--color-fg-subtle)]">
                    Subtle: meta and timestamps
                  </p>
                  <p className="text-sm text-[var(--color-accent)]">Accent: links and highlights</p>
                </div>
                <h3 className="pt-2 text-sm font-semibold text-[var(--color-fg)]">Marks</h3>
                <div className="flex items-center gap-4">
                  <LilyPadMark size={32} />
                  <BrandMark size={32} />
                  <BrandMark size={32} variant="lily" />
                </div>
              </Card>

              <Card>
                <EmptyState
                  title="No timers yet"
                  description="Timers post a message in chat every few minutes while you're live."
                  action={<Button size="sm">Create a timer</Button>}
                />
              </Card>
              <EmptyState
                bordered
                compact
                art="pad"
                title="Nothing matches that search"
                description="Try a shorter word."
              />
            </div>
          </div>
        </section>
      </div>
    </DashboardShell>
  );
}
