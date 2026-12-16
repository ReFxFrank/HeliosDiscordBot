import { PermissionFlagsBits, type Client, type Guild, type GuildMember } from 'discord.js';
import { prisma, type Prisma } from '@refx/database';
import {
  desiredJobRoles,
  managedJobRoles,
  type GameJob,
  type JobCatalog,
  type JobRolesConfig,
  type JobSyncUser,
} from '@refx/shared';
import { brandedEmbed } from '../lib/embeds';
import { guildChannel, guildTextChannel } from '../lib/guildChannel';
import { unsafeRoleReason } from '../lib/roleSafety';
import type { ConfigCache } from '../services/configCache';
import type { Logger } from '../logger';

/**
 * Game Job Roles (JOB_ROLES): keeps department and rank roles in line with
 * the jobs the FiveM server reports. Only roles mapped in the module's
 * settings are ever added or removed; every change is logged.
 */

export interface JobRolesDeps {
  config: ConfigCache;
  logger: Logger;
}

interface Snapshot {
  linked: boolean;
  jobs: GameJob[];
}

async function loadSnapshot(discordId: string): Promise<Snapshot | null> {
  const row = await prisma.gameJobSnapshot.findUnique({ where: { discordId } });
  return row ? { linked: row.linked, jobs: row.jobs as unknown as GameJob[] } : null;
}

/** Store the users' states, skipping any older than what we have. Returns the changed ids. */
export async function storeJobSync(users: JobSyncUser[]): Promise<string[]> {
  const changed: string[] = [];
  for (const user of users) {
    const syncedAt = new Date(user.at);
    const existing = await prisma.gameJobSnapshot.findUnique({
      where: { discordId: user.discordId },
      select: { syncedAt: true },
    });
    if (existing && existing.syncedAt > syncedAt) continue;
    const data = {
      linked: user.linked,
      jobs: user.jobs as unknown as Prisma.InputJsonValue,
      syncedAt,
    };
    await prisma.gameJobSnapshot.upsert({
      where: { discordId: user.discordId },
      create: { discordId: user.discordId, ...data },
      update: data,
    });
    changed.push(user.discordId);
  }
  return changed;
}

export async function storeJobCatalog(catalog: JobCatalog): Promise<void> {
  const data = catalog as unknown as Prisma.InputJsonValue;
  await prisma.gameJobCatalog.upsert({
    where: { id: 'default' },
    create: { id: 'default', data },
    update: { data },
  });
}

async function logChanges(
  member: GuildMember,
  config: JobRolesConfig,
  added: string[],
  removed: string[],
  skipped: string[],
  reason: string,
  unsafe: string[] = [],
): Promise<void> {
  if (!config.logChannelId) return;
  const channel = await guildTextChannel(member.guild, config.logChannelId);
  if (!channel) return;
  const lines = [
    ...added.map((id) => `➕ <@&${id}>`),
    ...removed.map((id) => `➖ <@&${id}>`),
    ...skipped.map((id) => `⚠️ <@&${id}> is above the bot's highest role, so it can't be changed`),
    ...unsafe.map((id) => `⛔ <@&${id}> has staff permissions, so the bot won't give it out`),
  ];
  await channel
    .send({
      embeds: [
        brandedEmbed({
          kind: removed.length > 0 && added.length === 0 ? 'warning' : 'info',
          title: 'Job roles updated',
          description: `${member} (${member.user.tag})\n${lines.join('\n')}\n-# ${reason}`.slice(
            0,
            4000,
          ),
        }),
      ],
      allowedMentions: { parse: [] },
    })
    .catch(() => undefined);
}

/** Bring one member's managed roles in line with their game jobs. */
export async function applyJobRoles(
  member: GuildMember,
  config: JobRolesConfig,
  snapshot: Snapshot | null,
  reason: string,
): Promise<{ added: number; removed: number }> {
  if (member.user.bot) return { added: 0, removed: 0 };
  const managed = managedJobRoles(config);
  const desired = desiredJobRoles(config, snapshot);
  const me = member.guild.members.me;
  const canManage = (roleId: string) => {
    const role = member.guild.roles.cache.get(roleId);
    return Boolean(role && me && !role.managed && me.roles.highest.comparePositionTo(role) > 0);
  };
  // Staff-level roles (Administrator, Ban Members, Manage Roles…) are never
  // ADDED: the mapping is set by anyone with Manage Server on the dashboard,
  // so adding them would let that person hand Admin to every member. Removing
  // a mapped role still works, so a demoted, fired or unlinked player loses a
  // rank role that carries moderation powers, exactly as before.
  const isUnsafe = (roleId: string) => {
    const role = member.guild.roles.cache.get(roleId);
    return Boolean(role && !role.managed && unsafeRoleReason(role));
  };

  const toAdd = [...desired].filter(
    (id) => !member.roles.cache.has(id) && member.guild.roles.cache.has(id),
  );
  const toRemove = [...managed].filter((id) => member.roles.cache.has(id) && !desired.has(id));
  const unsafe = toAdd.filter(isUnsafe);
  const skipped = [...toAdd.filter((id) => !isUnsafe(id)), ...toRemove].filter(
    (id) => !canManage(id),
  );
  const add = toAdd.filter((id) => !isUnsafe(id) && canManage(id));
  const remove = toRemove.filter(canManage);
  if (add.length === 0 && remove.length === 0) {
    if (skipped.length > 0 || unsafe.length > 0) {
      await logChanges(member, config, [], [], skipped, reason, unsafe);
    }
    return { added: 0, removed: 0 };
  }

  const auditReason = `Game Job Roles: ${reason}`;
  if (remove.length > 0) await member.roles.remove(remove, auditReason);
  if (add.length > 0) await member.roles.add(add, auditReason);
  await logChanges(member, config, add, remove, skipped, reason, unsafe);
  return { added: add.length, removed: remove.length };
}

async function enabledConfig(deps: JobRolesDeps, guildId: string): Promise<JobRolesConfig | null> {
  if (!(await deps.config.isEnabled(guildId, 'JOB_ROLES'))) return null;
  return deps.config.getConfig(guildId, 'JOB_ROLES');
}

/** /sync-me: re-check one member now and say what happened. */
export async function syncMemberJobRoles(
  member: GuildMember,
  deps: JobRolesDeps,
): Promise<{ status: 'off' | 'unlinked' | 'linked'; added: number; removed: number }> {
  const config = await enabledConfig(deps, member.guild.id);
  if (!config) return { status: 'off', added: 0, removed: 0 };
  const snapshot = await loadSnapshot(member.id);
  const result = await applyJobRoles(member, config, snapshot, 'used /sync-me');
  return { status: snapshot?.linked ? 'linked' : 'unlinked', ...result };
}

/** A member just joined: give them their roles straight away. */
export async function handleJobRolesJoin(member: GuildMember, deps: JobRolesDeps): Promise<void> {
  const config = await enabledConfig(deps, member.guild.id);
  if (!config) return;
  await applyJobRoles(member, config, await loadSnapshot(member.id), 'joined the server');
}

/** The game sent new state for these users: update them in every guild using the module. */
export async function syncUsersEverywhere(
  client: Client,
  deps: JobRolesDeps,
  discordIds: string[],
): Promise<void> {
  for (const guild of client.guilds.cache.values()) {
    const config = await enabledConfig(deps, guild.id);
    if (!config) continue;
    for (const discordId of discordIds) {
      const member =
        guild.members.cache.get(discordId) ??
        (await guild.members.fetch(discordId).catch(() => null));
      if (!member) continue;
      await applyJobRoles(
        member,
        config,
        await loadSnapshot(discordId),
        'job changed in game',
      ).catch((err: unknown) =>
        deps.logger.warn({ err, guildId: guild.id, discordId }, 'Job role sync failed'),
      );
    }
  }
}

/**
 * Problems that would make the module fail quietly: no Manage Roles, a log
 * channel the bot can't see or post in, mapped roles that were deleted or
 * sit above the bot's highest role.
 */
export async function checkJobRolesSetup(guild: Guild, deps: JobRolesDeps): Promise<string[]> {
  const problems: string[] = [];
  const config = await deps.config.getConfig(guild.id, 'JOB_ROLES');
  const me = guild.members.me ?? (await guild.members.fetchMe().catch(() => null));
  if (!me) return ['The bot can’t see its own membership in this server.'];
  if (!me.permissions.has(PermissionFlagsBits.ManageRoles)) {
    problems.push(
      'The bot is missing the Manage Roles permission, so it can’t give or remove any roles.',
    );
  }

  if (config.logChannelId) {
    const channel = await guildChannel(guild, config.logChannelId);
    if (!channel) {
      problems.push('The log channel no longer exists.');
    } else {
      const perms = channel.permissionsFor(me);
      const missing = [
        [PermissionFlagsBits.ViewChannel, 'View Channel'],
        [PermissionFlagsBits.SendMessages, 'Send Messages'],
        [PermissionFlagsBits.EmbedLinks, 'Embed Links'],
      ]
        .filter(([flag]) => !perms?.has(flag as bigint))
        .map(([, name]) => name);
      if (missing.length > 0) {
        problems.push(
          `The bot can’t use #${channel.name}: it needs ${missing.join(', ')} there (check the channel’s category permissions).`,
        );
      }
    }
  } else {
    problems.push('No log channel is set, so role changes aren’t recorded anywhere.');
  }

  const deleted: string[] = [];
  const above: string[] = [];
  const unsafe: string[] = [];
  for (const roleId of managedJobRoles(config)) {
    const role = guild.roles.cache.get(roleId);
    if (!role) deleted.push(roleId);
    else if (role.managed || me.roles.highest.comparePositionTo(role) <= 0) above.push(role.name);
    else {
      const why = unsafeRoleReason(role);
      if (why) unsafe.push(`${role.name} (${why})`);
    }
  }
  if (unsafe.length > 0) {
    problems.push(
      `${unsafe.length} mapped role${unsafe.length === 1 ? ' has' : 's have'} staff permissions, so the bot won’t give ${unsafe.length === 1 ? 'it' : 'them'} out (it still removes them when a player loses that job): ${unsafe.slice(0, 15).join(', ')}${unsafe.length > 15 ? '…' : ''}. Map a role without those permissions, or give staff roles by hand in Discord.`,
    );
  }
  if (above.length > 0) {
    problems.push(
      `${above.length} mapped role${above.length === 1 ? ' is' : 's are'} above (or equal to) the bot’s highest role “${me.roles.highest.name}”, so the bot can’t give or remove ${above.length === 1 ? 'it' : 'them'}: ${above.slice(0, 15).join(', ')}${above.length > 15 ? '…' : ''}. Drag the bot’s role above them in Server Settings → Roles.`,
    );
  }
  if (deleted.length > 0) {
    problems.push(
      `${deleted.length} mapped role${deleted.length === 1 ? ' was' : 's were'} deleted in Discord. Re-map or clear ${deleted.length === 1 ? 'it' : 'them'} and save.`,
    );
  }
  return problems;
}

/** Re-check everyone in a guild (dashboard "Resync everyone"). */
export async function resyncGuildJobRoles(
  guild: Guild,
  deps: JobRolesDeps,
): Promise<{ checked: number; changed: number; error?: string }> {
  const config = await enabledConfig(deps, guild.id);
  if (!config) return { checked: 0, changed: 0, error: 'The Game Job Roles module is off.' };
  const members = await guild.members.fetch();
  const snapshots = await prisma.gameJobSnapshot.findMany({
    where: { discordId: { in: [...members.keys()] } },
  });
  const byId = new Map(
    snapshots.map((s) => [s.discordId, { linked: s.linked, jobs: s.jobs as unknown as GameJob[] }]),
  );
  let changed = 0;
  for (const member of members.values()) {
    const result = await applyJobRoles(
      member,
      config,
      byId.get(member.id) ?? null,
      'full resync',
    ).catch((err: unknown) => {
      deps.logger.warn({ err, guildId: guild.id, memberId: member.id }, 'Job role resync failed');
      return { added: 0, removed: 0 };
    });
    if (result.added + result.removed > 0) changed++;
  }
  return { checked: members.size, changed };
}
