import type { Client, Guild, GuildMember } from 'discord.js';
import { prisma } from '@refx/database';
import { parseModuleConfig, type BirthdaysConfig } from '@refx/shared';
import { QUEUE_NAMES } from '@refx/jobs';
import { applyPlaceholders, type PlaceholderMember } from '../lib/placeholders';
import { guildTextChannel } from '../lib/guildChannel';
import { isSafeAssignableRole } from '../lib/roleSafety';
import { birthdayJobId, type JobService } from '../services/jobs';
import type { Logger } from '../logger';

export interface BirthdayDeps {
  client: Client;
  logger: Logger;
  jobs: JobService;
}

async function getBirthdaysState(
  guildId: string,
): Promise<{ enabled: boolean; config: BirthdaysConfig }> {
  const row = await prisma.guildModuleConfig.findUnique({
    where: { guildId_module: { guildId, module: 'BIRTHDAYS' } },
    select: { enabled: true, config: true },
  });
  return {
    enabled: row?.enabled ?? false,
    config: parseModuleConfig('BIRTHDAYS', row?.config ?? {}),
  };
}

function memberPlaceholder(member: GuildMember, guild: Guild): PlaceholderMember {
  return {
    user: {
      id: member.id,
      tag: member.user.tag,
      username: member.user.username,
      createdTimestamp: member.user.createdTimestamp,
    },
    guild: { name: guild.name, memberCount: guild.memberCount },
  };
}

/**
 * Arm a guild's daily birthday run at the configured UTC hour via BullMQ's
 * native cron scheduler. A handler can't re-arm its own jobId (the active key
 * is locked, then removeOnComplete deletes it — the daily loop would die after
 * one run), so the scheduler owns the cadence. Idempotent per guild; re-calling
 * updates the hour.
 */
export async function scheduleNextBirthdayRun(
  guildId: string,
  config: BirthdaysConfig,
  jobs: JobService,
): Promise<void> {
  await jobs.scheduleCron(
    QUEUE_NAMES.birthdayAnnounce,
    birthdayJobId(guildId),
    `0 ${config.announceHourUtc} * * *`,
    'birthdayAnnounce',
    { guildId },
  );
}

/**
 * Daily birthday run: rotate the optional birthday role (remove yesterday's,
 * add today's) and announce today's birthdays. Always re-arms the next day so
 * the loop persists. No-ops the announce when the module is disabled.
 */
export async function runBirthdayAnnounce(guildId: string, deps: BirthdayDeps): Promise<void> {
  const { enabled, config } = await getBirthdaysState(guildId);
  // Re-arm based on enabled state (read from the DB), not guild-cache presence,
  // so the daily loop survives a wrong-shard pickup; disabling stops it.
  if (!enabled) return;
  const guild = deps.client.guilds.cache.get(guildId);

  if (guild) {
    const now = new Date();
    const todayMonth = now.getUTCMonth() + 1;
    const todayDay = now.getUTCDate();
    const yesterday = new Date(now);
    yesterday.setUTCDate(yesterday.getUTCDate() - 1);

    const role = config.roleId ? guild.roles.cache.get(config.roleId) : null;
    if (role) {
      const past = await prisma.birthday.findMany({
        where: { guildId, month: yesterday.getUTCMonth() + 1, day: yesterday.getUTCDate() },
        select: { userId: true },
      });
      for (const entry of past) {
        const member = await guild.members.fetch(entry.userId).catch(() => null);
        if (member?.roles.cache.has(role.id))
          await member.roles.remove(role.id).catch(() => undefined);
      }
    }

    const todays = await prisma.birthday.findMany({
      where: { guildId, month: todayMonth, day: todayDay },
      select: { userId: true },
    });
    if (todays.length > 0) {
      const lines: string[] = [];
      const mentioned: string[] = [];
      for (const entry of todays) {
        const member = await guild.members.fetch(entry.userId).catch(() => null);
        if (!member) continue;
        // Removal of yesterday's role (above) works for any role; adding never
        // hands out a role with staff powers (lib/roleSafety).
        if (role && isSafeAssignableRole(role)) {
          await member.roles.add(role.id).catch(() => undefined);
        }
        lines.push(applyPlaceholders(config.message, memberPlaceholder(member, guild)));
        mentioned.push(member.id);
      }
      if (config.channelId && lines.length > 0) {
        const channel = await guildTextChannel(guild, config.channelId);
        if (channel) {
          await channel
            .send({
              content: lines.join('\n').slice(0, 2000),
              allowedMentions: { users: mentioned },
            })
            .catch(() => undefined);
        }
      }
    }
  }
  // No self-reschedule: the cron scheduler arms tomorrow's run.
}

/** Re-arm daily birthday jobs for enabled guilds this shard owns. */
export async function reconcileBirthdays(client: Client, jobs: JobService): Promise<void> {
  const guildIds = [...client.guilds.cache.keys()];
  if (guildIds.length === 0) return;
  const rows = await prisma.guildModuleConfig.findMany({
    where: { module: 'BIRTHDAYS', enabled: true, guildId: { in: guildIds } },
    select: { guildId: true, config: true },
  });
  for (const row of rows) {
    await scheduleNextBirthdayRun(
      row.guildId,
      parseModuleConfig('BIRTHDAYS', row.config ?? {}),
      jobs,
    );
  }
}
