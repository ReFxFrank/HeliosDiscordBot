import { prisma } from '@refx/database';
import { fivemHostProblem } from './fivem-host';

/**
 * Why the FiveM host in `input` can't be saved for this server (null: it
 * can). The bot polls that host from inside the Docker network, so only a
 * public address may be saved, from the FiveM page and from a config import
 * alike. Checked here rather than in fivemConfigSchema, so configs saved
 * before this stay valid, and only when the host changes, so a server's other
 * FiveM settings always stay editable (the bot re-checks the host every time
 * it polls anyway).
 *
 * Not a 'use server' file on purpose: callers are server actions that
 * already checked access, so the DNS lookup never runs for someone who can't
 * save.
 */
export async function fivemHostChangeProblem(
  guildId: string,
  input: unknown,
): Promise<string | null> {
  const raw =
    input && typeof input === 'object' && !Array.isArray(input)
      ? (input as Record<string, unknown>).host
      : undefined;
  const host = typeof raw === 'string' ? raw : '';
  const saved = await prisma.guildModuleConfig.findUnique({
    where: { guildId_module: { guildId, module: 'FIVEM' } },
    select: { config: true },
  });
  const savedHost = (saved?.config as { host?: unknown } | null)?.host;
  if (host.trim() === (typeof savedHost === 'string' ? savedHost.trim() : '')) return null;
  return fivemHostProblem(host);
}
