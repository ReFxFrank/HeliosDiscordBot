import { notFound } from 'next/navigation';
import { prisma, verifyOverlayLinkKey } from '@refx/database';
import { twitchChatConfigSchema } from '@refx/shared';
import { defaultCounterLabel, overlayCounterName } from '../../../../lib/counter-overlay';
import { CounterDisplay } from './counter';

export const dynamic = 'force-dynamic';

export const metadata = { title: 'Counter overlay', robots: { index: false } };

type Search = Record<string, string | string[] | undefined>;

function one(value: string | string[] | undefined): string | undefined {
  return Array.isArray(value) ? value[0] : value;
}

/** A CSS colour from the link: #rgb/#rrggbb or a plain colour name. */
function colour(value: string | undefined, fallback: string): string {
  if (!value) return fallback;
  if (/^[0-9a-f]{3}([0-9a-f]{3})?$/i.test(value)) return `#${value}`;
  if (/^#[0-9a-f]{3}([0-9a-f]{3})?$/i.test(value) || /^[a-z]{3,20}$/i.test(value)) return value;
  return fallback;
}

/**
 * The words before the number. A command's own use count ("cmd:<id>", from a
 * bare $(count)) is named after the command: !deaths → "Deaths:".
 */
async function labelFor(guildId: string, name: string): Promise<string> {
  if (!name.startsWith('cmd:')) return defaultCounterLabel(name);
  const row = await prisma.guildModuleConfig.findUnique({
    where: { guildId_module: { guildId, module: 'TWITCH_CHAT' } },
    select: { config: true },
  });
  const parsed = twitchChatConfigSchema.safeParse(row?.config ?? {});
  const command = parsed.success
    ? parsed.data.commands.find((c) => c.id === name.slice(4))
    : undefined;
  return command ? defaultCounterLabel(command.name.replace(/^!+/, '')) : '';
}

/**
 * The OBS browser source for a Twitch counter, e.g.
 * /overlay/counter/<key>?name=deaths&label=Deaths:&size=64&color=ffffff
 */
export default async function CounterOverlayPage({
  params,
  searchParams,
}: {
  params: Promise<{ key: string }>;
  searchParams: Promise<Search>;
}) {
  const { key } = await params;
  const guildId = await verifyOverlayLinkKey(key, 'counters');
  if (!guildId) notFound();
  const search = await searchParams;
  const name = overlayCounterName(one(search.name) ?? '');
  if (!name) notFound();
  const label = (one(search.label) ?? (await labelFor(guildId, name))).slice(0, 60);
  const size = Math.min(Math.max(Number(one(search.size)) || 64, 12), 400);
  const align = one(search.align);
  const color = one(search.color);
  const outline = one(search.outline);
  return (
    <>
      {/* OBS shows the page's background; keep it see-through. */}
      <style>{'html,body{background:transparent!important;background-image:none!important}'}</style>
      <CounterDisplay
        apiKey={key}
        name={name}
        label={label}
        size={size}
        color={colour(color, '#ffffff')}
        outline={colour(outline, '#000000')}
        stickers={!color && !outline}
        align={align === 'center' || align === 'right' ? align : 'left'}
      />
    </>
  );
}
