import {
  ActionRowBuilder,
  ActivityType,
  ButtonBuilder,
  ButtonStyle,
  EmbedBuilder,
  type Client,
  type Guild,
  type Message,
  type MessageCreateOptions,
} from 'discord.js';
import {
  BRAND,
  COLORS,
  FIVEM_REDIS_KEYS,
  discordIdFromIdentifiers,
  fivemConnectAddress,
  nextRestart,
  type FivemConfig,
  type FivemPlayer,
  type FivemSnapshot,
} from '@refx/shared';
import { buildCustomId } from '../framework/customId';
import type { BotContext } from '../framework/context';
import { fetchFivemJson } from '../lib/fivemHost';

/**
 * FiveM city integration. One ticker per shard polls every guild with the
 * FIVEM module on, then:
 *
 *   - edits the live status panel (one bot-owned message, id kept in Redis),
 *   - sets the bot's presence ("42/128 in the city"),
 *   - posts up/down alerts on state changes (after `offlineAfterFailures`
 *     consecutive misses, so one dropped poll doesn't page anyone),
 *   - posts restart warnings ahead of each scheduled restart.
 *
 * The snapshot goes to Redis so `/status`, `/players` and the dashboard read
 * the same thing without hitting the game server again.
 */

const TICK_MS = 15_000;
const FETCH_TIMEOUT_MS = 5_000;
/** An outage this close to a scheduled restart is reported as the restart. */
const RESTART_GRACE_MS = 10 * 60_000;
/** Restart warnings are only sent within this window after their mark. */
const WARN_WINDOW_MS = 90_000;

interface GuildState {
  lastPollAt: number;
  failures: number;
  /** null until the first poll settles, so a bot restart never alerts. */
  online: boolean | null;
  onlineSince: string | null;
}

/** dynamic.json is a few hundred bytes; anything near this is not a FiveM server. */
const DYNAMIC_MAX_BYTES = 256 * 1024;
/** players.json with identifiers runs ~1 KB a player; this fits a full 2048-slot city. */
const PLAYERS_MAX_BYTES = 2 * 1024 * 1024;
/** FiveM's hard slot limit; extra entries are ignored. */
const MAX_PLAYERS = 2048;
/** Never poll one guild's host more often than this, even on dashboard refreshes. */
const MIN_FORCED_POLL_MS = 10_000;

type JsonFetcher = (
  host: string,
  port: number,
  path: '/dynamic.json' | '/players.json',
  maxBytes: number,
) => Promise<unknown>;

/** Guarded fetch: public hosts only, pinned DNS, no redirects, deadline and body cap. */
const defaultFetcher: JsonFetcher = (host, port, path, maxBytes) =>
  fetchFivemJson(host, port, path, { timeoutMs: FETCH_TIMEOUT_MS, maxBytes });

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}

function finiteNumber(value: unknown): number {
  const n = Number(value);
  return Number.isFinite(n) ? n : 0;
}

/** Strip FiveM colour codes (^1..^9) from a hostname. */
function stripColours(text: string): string {
  return text.replace(/\^\d/g, '').trim();
}

/** Turn a players.json body into a bounded player list; a wrong shape is an empty list. */
export function parsePlayers(body: unknown): FivemPlayer[] {
  if (!Array.isArray(body)) return [];
  const list: FivemPlayer[] = [];
  for (const entry of body.slice(0, MAX_PLAYERS)) {
    if (!isRecord(entry)) continue;
    const identifiers = Array.isArray(entry.identifiers)
      ? entry.identifiers
          .slice(0, 32)
          .filter((id): id is string => typeof id === 'string' && id.length <= 128)
      : [];
    list.push({
      id: finiteNumber(entry.id),
      name: String(typeof entry.name === 'string' ? entry.name : 'Unknown').slice(0, 64),
      ping: finiteNumber(entry.ping),
      discordId: discordIdFromIdentifiers(identifiers),
    });
  }
  return list.sort((a, b) => a.id - b.id);
}

/** Poll the server's own endpoints. Throws when the server is unreachable or the host is refused. */
export async function pollFivem(
  config: Pick<FivemConfig, 'host' | 'port'>,
  fetcher: JsonFetcher = defaultFetcher,
): Promise<Omit<FivemSnapshot, 'onlineSince' | 'checkedAt'>> {
  const host = config.host.trim();
  const [dynamic, players] = await Promise.all([
    fetcher(host, config.port, '/dynamic.json', DYNAMIC_MAX_BYTES),
    // players.json can be locked down (sv_requestParanoia); the count still works.
    fetcher(host, config.port, '/players.json', PLAYERS_MAX_BYTES).catch(() => null),
  ]);
  if (!isRecord(dynamic)) throw new Error('dynamic.json is not an object');
  const hostname = typeof dynamic.hostname === 'string' ? dynamic.hostname.slice(0, 256) : '';
  return {
    online: true,
    players: parsePlayers(players),
    maxPlayers: Math.max(0, Math.min(65_535, finiteNumber(dynamic.sv_maxclients))),
    hostname: stripColours(hostname),
  };
}

/** Player count from a snapshot: the list when we have it. */
export function playerCount(snapshot: FivemSnapshot): number {
  return snapshot.players.length;
}

function formatUptime(since: string | null, now: number): string {
  if (!since) return '--';
  const minutes = Math.max(0, Math.floor((now - new Date(since).getTime()) / 60_000));
  const days = Math.floor(minutes / 1440);
  const hours = Math.floor((minutes % 1440) / 60);
  const mins = minutes % 60;
  if (days > 0) return `${days}d ${hours}h`;
  if (hours > 0) return `${hours}h ${mins}m`;
  return `${mins}m`;
}

/** The status embed shared by the panel and `/status`. */
export function buildStatusEmbed(
  config: FivemConfig,
  snapshot: FivemSnapshot | null,
  iconUrl: string | null = null,
): EmbedBuilder {
  const now = Date.now();
  const online = snapshot?.online ?? false;
  const address = fivemConnectAddress(config);
  const restart = nextRestart(config, new Date(now));
  const embed = new EmbedBuilder()
    .setColor(online ? COLORS.success : COLORS.danger)
    .setAuthor({ name: BRAND.name })
    .setTitle(config.serverName)
    .addFields(
      { name: 'STATUS', value: online ? '🟢 Online' : '🔴 Offline', inline: true },
      {
        name: 'PLAYERS',
        value: snapshot && online ? `${playerCount(snapshot)}/${snapshot.maxPlayers}` : '0/0',
        inline: true,
      },
      {
        name: 'UPTIME',
        value: online ? formatUptime(snapshot?.onlineSince ?? null, now) : '--',
        inline: true,
      },
      {
        name: 'F8 CONNECT COMMAND',
        value: address ? `\`\`\`connect ${address}\`\`\`` : '*Not configured*',
      },
      {
        name: 'NEXT RESTART',
        value: restart
          ? `<t:${Math.floor(restart.getTime() / 1000)}:t> (<t:${Math.floor(restart.getTime() / 1000)}:R>)`
          : 'Not scheduled',
      },
    )
    .setFooter({ text: `${BRAND.footer} • Updated every ${config.pollIntervalSeconds}s` })
    .setTimestamp(snapshot ? new Date(snapshot.checkedAt) : new Date(now));
  if (iconUrl) embed.setThumbnail(iconUrl);
  if (config.panelImageUrl) embed.setImage(config.panelImageUrl);
  return embed;
}

/** Connect (cfx.re join link) + Players buttons under the panel. */
export function buildStatusComponents(config: FivemConfig) {
  const row = new ActionRowBuilder<ButtonBuilder>();
  const code = config.joinCode.trim();
  if (code) {
    row.addComponents(
      new ButtonBuilder()
        .setStyle(ButtonStyle.Link)
        .setLabel('Connect')
        .setEmoji('🎮')
        .setURL(`https://cfx.re/join/${encodeURIComponent(code)}`),
    );
  }
  row.addComponents(
    new ButtonBuilder()
      .setStyle(ButtonStyle.Secondary)
      .setLabel('Players')
      .setEmoji('👥')
      .setCustomId(buildCustomId('fivem', 'players')),
  );
  return [row];
}

/** `/players` and the Players button: names, ids and pings, trimmed to fit. */
export function buildPlayersEmbed(
  config: FivemConfig,
  snapshot: FivemSnapshot | null,
): EmbedBuilder {
  const embed = new EmbedBuilder()
    .setColor(COLORS.brand)
    .setTitle(`${config.serverName} — players`)
    .setFooter({ text: BRAND.footer })
    .setTimestamp(snapshot ? new Date(snapshot.checkedAt) : new Date());
  if (!snapshot?.online) return embed.setDescription('🔴 The city is offline right now.');
  if (snapshot.players.length === 0) {
    return embed.setDescription(
      snapshot.maxPlayers > 0
        ? `Nobody in the city right now (0/${snapshot.maxPlayers}).`
        : 'Nobody in the city right now.',
    );
  }
  const lines: string[] = [];
  let length = 0;
  for (const p of snapshot.players) {
    const who = p.discordId ? ` · <@${p.discordId}>` : '';
    const line = `\`${String(p.id).padStart(3, ' ')}\` ${p.name.replace(/[`*_~|]/g, '')}${who} · ${p.ping}ms`;
    if (length + line.length + 1 > 3900) {
      lines.push(`…and ${snapshot.players.length - lines.length} more`);
      break;
    }
    lines.push(line);
    length += line.length + 1;
  }
  return embed
    .setDescription(lines.join('\n'))
    .setAuthor({ name: `${snapshot.players.length}/${snapshot.maxPlayers} in the city` });
}

/** Read the last snapshot for a guild from Redis. */
export async function readSnapshot(ctx: Pick<BotContext, 'redis'>, guildId: string) {
  const raw = await ctx.redis.get(FIVEM_REDIS_KEYS.status(guildId)).catch(() => null);
  if (!raw) return null;
  try {
    return JSON.parse(raw) as FivemSnapshot;
  } catch {
    return null;
  }
}

export class FivemService {
  private readonly state = new Map<string, GuildState>();
  /**
   * When each guild's last dashboard-forced poll started. Kept apart from
   * `state` (which a guild only gets once its first poll gets going) so it can
   * be stamped before the poll begins.
   */
  private readonly lastForcedAt = new Map<string, number>();
  /** The poll currently running per guild; ticks and refreshes share it. */
  private readonly inflight = new Map<string, Promise<FivemSnapshot | null>>();
  /** When each guild last had a new panel posted ("Post panel"), stamped before it starts. */
  private readonly lastRepostAt = new Map<string, number>();
  /** Rate-limited refreshes waiting to re-render a guild's panel, folded into one. */
  private readonly rerenders = new Map<
    string,
    { promise: Promise<void>; again: boolean; repost: boolean }
  >();
  private timer: NodeJS.Timeout | null = null;
  private ticking = false;

  constructor(
    private readonly ctx: Omit<BotContext, 'fivem'>,
    /** Test hook: what a poll fetches (defaults to the guarded game-server fetch). */
    private readonly poll: typeof pollFivem = pollFivem,
  ) {}

  start(): void {
    if (this.timer) return;
    this.timer = setInterval(() => void this.tick(), TICK_MS);
    void this.tick();
  }

  stop(): void {
    if (this.timer) clearInterval(this.timer);
    this.timer = null;
  }

  /**
   * Re-render a guild's panel now (dashboard save / deploy button). Only a
   * `repost` creates a panel message; otherwise an existing one is edited.
   */
  async refresh(guildId: string, repost = false): Promise<void> {
    const guild = this.ctx.client.guilds.cache.get(guildId);
    if (!guild) return;
    const now = Date.now();
    // A burst of "Post panel" clicks posts one panel: within MIN_FORCED_POLL_MS
    // of the last repost, another only edits the panel that was just posted.
    // Stamped before anything is awaited, so a concurrent burst all sees it.
    if (repost) {
      if (now - (this.lastRepostAt.get(guildId) ?? 0) < MIN_FORCED_POLL_MS) repost = false;
      else this.lastRepostAt.set(guildId, now);
    }
    // Dashboard saves and refresh clicks can come in bursts, and each one is
    // dispatched concurrently. Polling the host on every one would let a
    // manager hammer any server through the bot (and pile up big players.json
    // bodies in memory). So: at most one poll per guild at a time, and at most
    // one forced poll per MIN_FORCED_POLL_MS, stamped *before* it starts so a
    // concurrent burst all sees it. Anything over that waits for the running
    // poll (if any) and re-renders from the last snapshot, folded into a
    // single re-render per guild, and leaves new settings to the next tick
    // (at most TICK_MS away).
    if (
      this.inflight.has(guildId) ||
      now - (this.lastForcedAt.get(guildId) ?? 0) < MIN_FORCED_POLL_MS
    ) {
      return this.rerenderPanel(guild, repost);
    }
    this.lastForcedAt.set(guildId, now);
    const st = this.state.get(guildId);
    if (st) st.lastPollAt = 0;
    await this.pollOnce(guild, true, repost);
  }

  /**
   * Re-render a guild's panel from its last snapshot once the running poll (if
   * any) is done. Calls that land while one is queued or running fold into a
   * single re-run, so a burst makes at most two Discord edits, and at most one
   * new panel (a repost is only ever let through once per window, above).
   */
  private rerenderPanel(guild: Guild, repost: boolean): Promise<void> {
    const pending = this.rerenders.get(guild.id);
    if (pending) {
      pending.again = true;
      pending.repost ||= repost;
      return pending.promise;
    }
    const entry = { promise: Promise.resolve(), again: false, repost };
    this.rerenders.set(guild.id, entry);
    entry.promise = (async () => {
      try {
        do {
          entry.again = false;
          const post = entry.repost;
          entry.repost = false;
          await this.inflight.get(guild.id)?.catch(() => null);
          const st = this.state.get(guild.id);
          if (st) st.lastPollAt = 0;
          if (!(await this.ctx.config.isEnabled(guild.id, 'FIVEM'))) return;
          const config = await this.ctx.config.getConfig(guild.id, 'FIVEM');
          const snapshot = await readSnapshot(this.ctx, guild.id);
          if (snapshot) await this.updatePanel(guild, config, snapshot, post);
        } while (entry.again);
      } finally {
        if (this.rerenders.get(guild.id) === entry) this.rerenders.delete(guild.id);
      }
    })();
    return entry.promise;
  }

  /** Run pollGuild unless one is already running for this guild, in which case share it. */
  private pollOnce(guild: Guild, force: boolean, postPanel = false): Promise<FivemSnapshot | null> {
    const running = this.inflight.get(guild.id);
    if (running) return running;
    const poll: Promise<FivemSnapshot | null> = this.pollGuild(guild, force, postPanel).finally(
      () => {
        if (this.inflight.get(guild.id) === poll) this.inflight.delete(guild.id);
      },
    );
    this.inflight.set(guild.id, poll);
    return poll;
  }

  private async tick(): Promise<void> {
    if (this.ticking) return;
    this.ticking = true;
    try {
      let presenceSet = false;
      for (const guild of this.ctx.client.guilds.cache.values()) {
        const snapshot = await this.pollOnce(guild, false).catch((err: unknown) => {
          this.ctx.logger.warn({ err, guildId: guild.id }, 'FiveM poll failed');
          return null;
        });
        if (!presenceSet && snapshot) presenceSet = await this.updatePresence(guild, snapshot);
      }
    } finally {
      this.ticking = false;
    }
  }

  /** Poll one guild if due. Returns the snapshot used (fresh or cached), or null when off. */
  private async pollGuild(
    guild: Guild,
    force: boolean,
    postPanel = false,
  ): Promise<FivemSnapshot | null> {
    if (!(await this.ctx.config.isEnabled(guild.id, 'FIVEM'))) return null;
    const config = await this.ctx.config.getConfig(guild.id, 'FIVEM');
    if (!config.host.trim()) return null;

    const now = Date.now();
    let st = this.state.get(guild.id);
    if (!st) {
      const previous = await readSnapshot(this.ctx, guild.id);
      st = {
        lastPollAt: 0,
        failures: 0,
        online: null,
        onlineSince: previous?.online ? previous.onlineSince : null,
      };
      this.state.set(guild.id, st);
    }

    await this.maybeWarnRestart(guild, config, now);

    if (!force && now - st.lastPollAt < config.pollIntervalSeconds * 1000) {
      return readSnapshot(this.ctx, guild.id);
    }
    st.lastPollAt = now;

    let snapshot: FivemSnapshot;
    try {
      const result = await this.poll(config);
      st.failures = 0;
      if (!st.onlineSince) st.onlineSince = new Date(now).toISOString();
      snapshot = { ...result, onlineSince: st.onlineSince, checkedAt: new Date(now).toISOString() };
      if (st.online === false) await this.sendAlert(guild, config, 'up', snapshot);
      st.online = true;
    } catch (err) {
      // A refused host (internal address, bad syntax) never fixes itself, so
      // say why once instead of silently showing "offline".
      const refused =
        err instanceof Error && /^(Invalid FiveM host|Refusing to fetch)/.test(err.message);
      if (refused && st.failures === 0) {
        this.ctx.logger.warn({ guildId: guild.id, reason: err.message }, 'FiveM host refused');
      }
      st.failures += 1;
      const previous = await readSnapshot(this.ctx, guild.id);
      if (st.failures < config.offlineAfterFailures && previous) {
        // Not declared down yet: keep showing the last good state.
        this.ctx.logger.debug(
          { err, guildId: guild.id, failures: st.failures },
          'FiveM poll missed',
        );
        return previous;
      }
      snapshot = {
        online: false,
        players: [],
        maxPlayers: previous?.maxPlayers ?? 0,
        hostname: previous?.hostname ?? '',
        onlineSince: null,
        checkedAt: new Date(now).toISOString(),
      };
      if (st.online === true) await this.sendAlert(guild, config, 'down', snapshot);
      st.online = false;
      st.onlineSince = null;
    }

    await this.ctx.redis
      .set(FIVEM_REDIS_KEYS.status(guild.id), JSON.stringify(snapshot), 'EX', 3600)
      .catch(() => undefined);
    await this.updatePanel(guild, config, snapshot, postPanel);
    return snapshot;
  }

  private async updatePresence(guild: Guild, snapshot: FivemSnapshot): Promise<boolean> {
    const config = await this.ctx.config.getConfig(guild.id, 'FIVEM');
    if (!config.presenceEnabled) return false;
    const client: Client = this.ctx.client;
    const text = snapshot.online
      ? config.presenceFormat
          .replaceAll('{players}', String(playerCount(snapshot)))
          .replaceAll('{max}', String(snapshot.maxPlayers))
          .replaceAll('{server}', config.serverName)
      : `${config.serverName} is offline`;
    client.user?.setActivity({ name: text.slice(0, 128), type: ActivityType.Watching });
    return true;
  }

  private async sendable(guild: Guild, channelId: string | null) {
    if (!channelId) return null;
    const channel =
      guild.channels.cache.get(channelId) ??
      (await guild.channels.fetch(channelId).catch(() => null));
    return channel && channel.isTextBased() && !channel.isDMBased() ? channel : null;
  }

  /**
   * Edit the panel message in place. A new message is only posted when
   * `allowPost` is set (the dashboard's "Post new panel"), so turning the module
   * on or running /refx-setup never posts into a channel by itself. With
   * `allowPost` the old panel is left alone and a new one is posted and
   * remembered instead.
   */
  private async updatePanel(
    guild: Guild,
    config: FivemConfig,
    snapshot: FivemSnapshot,
    allowPost: boolean,
  ) {
    const channel = await this.sendable(guild, config.panelChannelId);
    if (!channel) return;
    const payload = {
      embeds: [buildStatusEmbed(config, snapshot, guild.iconURL({ extension: 'png', size: 256 }))],
      components: buildStatusComponents(config),
    };
    const key = FIVEM_REDIS_KEYS.panelMessage(guild.id);
    const stored = allowPost ? null : await this.ctx.redis.get(key).catch(() => null);
    let message: Message | null = null;
    if (stored) {
      const [channelId, messageId] = stored.split(':');
      if (channelId === channel.id && messageId) {
        message = await channel.messages.fetch(messageId).catch(() => null);
      }
    }
    if (message) {
      await message
        .edit(payload)
        .catch((err: unknown) =>
          this.ctx.logger.warn({ err, guildId: guild.id }, 'FiveM panel edit failed'),
        );
      return;
    }
    if (!allowPost) return;
    const sent = await channel.send(payload as MessageCreateOptions).catch((err: unknown) => {
      this.ctx.logger.warn({ err, guildId: guild.id }, 'FiveM panel post failed');
      return null;
    });
    if (sent) await this.ctx.redis.set(key, `${channel.id}:${sent.id}`).catch(() => undefined);
  }

  private nearRestart(config: FivemConfig, now: number): boolean {
    // The restart that just happened is the "next" one as seen 10 minutes ago.
    const previous = nextRestart(config, new Date(now - RESTART_GRACE_MS));
    return previous !== null && Math.abs(previous.getTime() - now) <= RESTART_GRACE_MS;
  }

  private async sendAlert(
    guild: Guild,
    config: FivemConfig,
    kind: 'up' | 'down',
    snapshot: FivemSnapshot,
  ): Promise<void> {
    const channel = await this.sendable(guild, config.alertsChannelId);
    if (!channel) return;
    const now = Date.now();
    const address = fivemConnectAddress(config);
    const embed = new EmbedBuilder().setFooter({ text: BRAND.footer }).setTimestamp(now);
    if (kind === 'down') {
      const restart = this.nearRestart(config, now);
      embed
        .setColor(restart ? COLORS.warning : COLORS.danger)
        .setTitle(restart ? '🔁 Scheduled restart' : '🔴 City offline')
        .setDescription(
          restart
            ? `${config.serverName} is restarting. It'll be back in a few minutes.`
            : `${config.serverName} isn't responding. Staff have been notified. Hang tight!`,
        );
    } else {
      embed
        .setColor(COLORS.success)
        .setTitle('🟢 City is back online')
        .setDescription(
          `${config.serverName} is up with ${playerCount(snapshot)}/${snapshot.maxPlayers} players.` +
            (address ? `\nF8: \`connect ${address}\`` : ''),
        );
    }
    await channel
      .send({
        content: config.alertsRoleId ? `<@&${config.alertsRoleId}>` : undefined,
        embeds: [embed],
        allowedMentions: { roles: config.alertsRoleId ? [config.alertsRoleId] : [] },
      })
      .catch((err: unknown) =>
        this.ctx.logger.warn({ err, guildId: guild.id }, 'FiveM alert failed'),
      );
  }

  private async maybeWarnRestart(guild: Guild, config: FivemConfig, now: number): Promise<void> {
    if (!config.alertsChannelId || config.restartWarnMinutes.length === 0) return;
    const restart = nextRestart(config, new Date(now));
    if (!restart) return;
    const msUntil = restart.getTime() - now;
    for (const minutes of config.restartWarnMinutes) {
      const mark = minutes * 60_000;
      if (msUntil > mark || msUntil <= mark - WARN_WINDOW_MS) continue;
      // SET NX dedupes across ticks, shards and bot restarts.
      const claimed = await this.ctx.redis
        .set(
          FIVEM_REDIS_KEYS.restartWarned(guild.id, `${restart.getTime()}:${minutes}`),
          '1',
          'EX',
          7200,
          'NX',
        )
        .catch(() => null);
      if (claimed !== 'OK') continue;
      const channel = await this.sendable(guild, config.alertsChannelId);
      if (!channel) return;
      const unix = Math.floor(restart.getTime() / 1000);
      await channel
        .send({
          embeds: [
            new EmbedBuilder()
              .setColor(COLORS.warning)
              .setTitle(`⏰ City restart in ${minutes} minute${minutes === 1 ? '' : 's'}`)
              .setDescription(
                `${config.serverName} restarts <t:${unix}:R> (<t:${unix}:t>). Find somewhere safe to park and log off.`,
              )
              .setFooter({ text: BRAND.footer })
              .setTimestamp(now),
          ],
        })
        .catch((err: unknown) =>
          this.ctx.logger.warn({ err, guildId: guild.id }, 'FiveM restart warning failed'),
        );
    }
  }
}
