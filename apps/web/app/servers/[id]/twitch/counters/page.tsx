import { overlayLinkKey, prisma } from '@refx/database';
import { headers } from 'next/headers';
import { loadTwitchPage } from '../../../../../lib/twitch-page';
import { CountersEditor } from '../../../../../components/twitch/data-editors';
import { OverlayLinkReset } from '../../../../../components/twitch/overlay-link-field';
import { PageHeader } from '../../../../../components/twitch/ui';

export const dynamic = 'force-dynamic';

export default async function TwitchCountersPage({ params }: { params: Promise<{ id: string }> }) {
  const { id } = await params;
  const { config } = await loadTwitchPage(id);
  const rows = await prisma.twitchCounter.findMany({
    where: { guildId: id },
    orderBy: { name: 'asc' },
  });
  const names = new Map(config.commands.map((c) => [`cmd:${c.id}`, `cmd:!${c.name}`]));
  const host = (await headers()).get('host') ?? '';
  const base = (process.env.AUTH_URL ?? `https://${host}`).replace(/\/+$/, '');
  return (
    <div className="flex flex-col gap-5">
      <PageHeader title="Counters">
        Named counters for things like deaths or wins. In chat: !count deaths, !count deaths +1, -1,
        =10 or reset. In responses: $(count deaths) adds one, $(getcount deaths) just shows it. Turn
        on Reset each stream to start a counter at 0 every time you go live. OBS link copies a
        browser source that shows the counter on stream; add &amp;label=Deaths:, &amp;size=64,
        &amp;color=ffffff or &amp;align=center to the link to style it.
      </PageHeader>
      <CountersEditor
        guildId={id}
        overlayUrl={`${base}/overlay/counter/${await overlayLinkKey(id, 'counters')}`}
        counters={rows.map((r) => ({
          name: r.name,
          label: names.get(r.name) ?? r.name,
          value: r.value,
          resetEachStream: r.resetEachStream,
        }))}
      />
      {/* All counters share one link (the counter is picked by ?name=), so one reset covers them. */}
      <div className="flex flex-wrap items-center justify-between gap-3 text-xs text-[var(--color-fg-muted)]">
        <span>If a counter’s OBS link leaked, reset it. Every counter gets a new link.</span>
        <OverlayLinkReset guildId={id} purpose="counters" label="Reset counter links" />
      </div>
    </div>
  );
}
