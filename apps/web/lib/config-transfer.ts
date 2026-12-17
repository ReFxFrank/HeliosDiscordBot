'use server';

import { revalidatePath } from 'next/cache';
import { z } from 'zod';
import { prisma } from '@refx/database';
import {
  BRAND,
  MODULES,
  MODULE_CONFIG_SCHEMAS,
  type Module,
  type ModuleWithSchema,
  withoutDeckDeviceNonces,
} from '@refx/shared';
import { assertCanManage, requireSession } from './auth-guards';
import { applyModuleConfig, applyModuleEnabled } from './config-core';
import { fivemHostChangeProblem } from './fivem-host-change';
import {
  applyTwitchChatConfig,
  savedTwitchSettings,
  twitchEnableProblem,
} from './twitch-channel-claim';

/**
 * Whole-server config backup + transfer. The export is a plain JSON snapshot
 * of every module's enabled flag + config blob; importing replays it through
 * the SAME validated, audited per-module path as a dashboard save, so a
 * malformed or hostile file can only be skipped, never applied raw.
 */

export async function exportGuildConfig(guildId: string): Promise<string> {
  const session = await requireSession();
  await assertCanManage(session, guildId);
  const rows = await prisma.guildModuleConfig.findMany({
    where: { guildId },
    select: { module: true, enabled: true, config: true },
  });
  const modules: Record<string, { enabled: boolean; config: unknown }> = {};
  for (const row of rows) {
    // Frog Deck device nonces make the device links: a backup file never holds
    // them (an import keeps the server's own device list anyway).
    const config = row.module === 'TWITCH_CHAT' ? withoutDeckDeviceNonces(row.config) : row.config;
    modules[row.module] = { enabled: row.enabled, config };
  }
  return JSON.stringify({ version: 1, exportedAt: new Date().toISOString(), modules }, null, 2);
}

const importSchema = z.object({
  version: z.literal(1),
  modules: z.record(z.string(), z.object({ enabled: z.boolean(), config: z.unknown().optional() })),
});

export interface ImportSummary {
  ok: boolean;
  error?: string;
  applied: string[];
  skipped: { module: string; reason: string }[];
}

export async function importGuildConfig(guildId: string, raw: string): Promise<ImportSummary> {
  const session = await requireSession();
  await assertCanManage(session, guildId);

  let parsed: z.infer<typeof importSchema>;
  try {
    parsed = importSchema.parse(JSON.parse(raw));
  } catch {
    return {
      ok: false,
      error: `That file is not a valid ${BRAND.name} config export.`,
      applied: [],
      skipped: [],
    };
  }

  const flags = await prisma.globalModuleFlag.findMany({
    where: { enabled: false },
    select: { module: true },
  });
  const globallyOff = new Set(flags.map((flag) => flag.module));

  const applied: string[] = [];
  const skipped: ImportSummary['skipped'] = [];
  for (const [name, entry] of Object.entries(parsed.modules)) {
    if (!(MODULES as readonly string[]).includes(name)) {
      skipped.push({ module: name, reason: 'unknown module' });
      continue;
    }
    const module = name as Module;
    if (globallyOff.has(module)) {
      skipped.push({ module: name, reason: 'disabled by the bot operator' });
      continue;
    }
    if (entry.config !== undefined && module in MODULE_CONFIG_SCHEMAS) {
      // A FiveM host gets the same public-address check as a FiveM page save
      // (only when it differs from the one already saved).
      if (module === 'FIVEM') {
        const hostProblem = await fivemHostChangeProblem(guildId, entry.config);
        if (hostProblem) {
          skipped.push({
            module: name,
            reason: `its FiveM server address was refused: ${hostProblem}`,
          });
          continue;
        }
      }
      // Twitch settings go through the same one-server-per-channel check as
      // a dashboard save, so a file can't claim another server's channel.
      const result =
        module === 'TWITCH_CHAT'
          ? await applyTwitchChatConfig(guildId, entry.config, session.user.id)
          : await applyModuleConfig(
              guildId,
              module as ModuleWithSchema,
              entry.config,
              session.user.id,
            );
      if (!result.ok) {
        skipped.push({
          module: name,
          reason:
            module === 'TWITCH_CHAT' && result.error?.startsWith('Another server')
              ? 'its Twitch channel belongs to another server'
              : 'invalid config',
        });
        continue;
      }
    }
    if (module === 'TWITCH_CHAT') {
      if (entry.enabled && (await twitchEnableProblem(guildId))) {
        skipped.push({ module: name, reason: 'its Twitch channel belongs to another server' });
        continue;
      }
      // Already off: don't write it again, which would refresh (and so revive)
      // a lapsed claim on the channel, the same as setModuleEnabled.
      if (!entry.enabled && !(await savedTwitchSettings(guildId))?.enabled) {
        applied.push(name);
        continue;
      }
    }
    await applyModuleEnabled(guildId, module, entry.enabled, session.user.id);
    applied.push(name);
  }

  revalidatePath(`/servers/${guildId}`);
  return { ok: true, applied, skipped };
}
