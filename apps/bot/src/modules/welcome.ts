import {
  AttachmentBuilder,
  EmbedBuilder,
  type GuildMember,
  type PartialGuildMember,
} from 'discord.js';
import { BRAND } from '@refx/shared';
import { applyPlaceholders } from '../lib/placeholders';
import { allowedMentionsForAuthor, moduleConfigAuthor } from '../lib/authoredMentions';
import { guildTextChannel } from '../lib/guildChannel';
import { isSafeAssignableRole } from '../lib/roleSafety';
import { renderWelcomeCard } from '../lib/welcomeCard';
import { buildEmbedFromSpec } from '../lib/embedSpec';
import type { BotContext } from '../framework/context';

async function fetchSendableChannel(member: GuildMember, channelId: string) {
  const cached = member.guild.channels.cache.get(channelId);
  const channel = cached ?? (await member.guild.channels.fetch(channelId).catch(() => null));
  if (channel && channel.isTextBased() && !channel.isDMBased()) return channel;
  return null;
}

/** Send the configured welcome message(s) and apply autoroles for a new member. */
export async function handleMemberJoin(member: GuildMember, ctx: BotContext): Promise<void> {
  await Promise.allSettled([sendWelcome(member, ctx), applyAutoroles(member, ctx)]);
}

async function sendWelcome(member: GuildMember, ctx: BotContext): Promise<void> {
  if (!(await ctx.config.isEnabled(member.guild.id, 'WELCOME'))) return;
  const config = await ctx.config.getConfig(member.guild.id, 'WELCOME');

  if (config.channelId) {
    const channel = await fetchSendableChannel(member, config.channelId);
    if (channel) {
      const files: AttachmentBuilder[] = [];
      if (config.cardEnabled) {
        try {
          const png = await renderWelcomeCard({
            displayName: member.displayName,
            avatarUrl: member.displayAvatarURL({ extension: 'png', size: 256 }),
            title: 'Welcome',
            subtitle: `Member #${member.guild.memberCount}`,
            backgroundUrl: config.cardBackground,
          });
          files.push(new AttachmentBuilder(png, { name: 'welcome.png' }));
        } catch (err) {
          ctx.logger.warn({ err, guildId: member.guild.id }, 'Welcome card render failed');
        }
      }
      const fill = (text: string) => applyPlaceholders(text, member);
      const embed = config.embedEnabled ? buildEmbedFromSpec(config.embed, fill) : null;
      if (embed) {
        const thumbnail =
          config.thumbnail === 'server'
            ? member.guild.iconURL({ extension: 'png', size: 256 })
            : config.thumbnail === 'user'
              ? member.displayAvatarURL({ extension: 'png', size: 256 })
              : config.thumbnail === 'custom'
                ? (config.embed.thumbnailUrl ?? null)
                : null;
        embed.setThumbnail(thumbnail);
        // The card renders inside the embed rather than as a loose attachment.
        if (files.length > 0) embed.setImage('attachment://welcome.png');
      }
      // The banner is its own image-only embed sent first, so it sits above the
      // welcome (an embed's own image always goes at the bottom). Same colour bar.
      const banner = config.bannerUrl
        ? new EmbedBuilder().setImage(config.bannerUrl).setColor(embed?.data.color ?? BRAND.color)
        : null;
      const embeds = [banner, embed].filter((e): e is EmbedBuilder => e !== null);
      const content = config.message.trim() ? fill(config.message) : undefined;
      if (content || embeds.length > 0 || files.length > 0) {
        await channel
          .send({
            content,
            embeds,
            files,
            // Ping the newcomer, never roles/everyone pasted into a template.
            allowedMentions: { users: [member.id] },
          })
          .catch((err: unknown) =>
            ctx.logger.warn({ err, guildId: member.guild.id }, 'Welcome send failed'),
          );
      }
    }
  }

  if (config.dmEnabled && config.dmMessage.trim()) {
    await member.send(applyPlaceholders(config.dmMessage, member)).catch(() => undefined);
  }
}

async function applyAutoroles(member: GuildMember, ctx: BotContext): Promise<void> {
  if (!(await ctx.config.isEnabled(member.guild.id, 'AUTOROLE'))) return;
  const config = await ctx.config.getConfig(member.guild.id, 'AUTOROLE');
  const roleIds = member.user.bot ? config.botRoleIds : config.humanRoleIds;
  const roles = roleIds.flatMap((id) => {
    const role = member.guild.roles.cache.get(id);
    return role ? [role] : [];
  });
  // Autoroles are set by anyone with Manage Server, so a role with staff powers
  // is never handed out on join (lib/roleSafety); a person gives those by hand.
  const unsafe = roles.filter((role) => !isSafeAssignableRole(role));
  if (unsafe.length > 0) {
    ctx.logger.warn(
      { guildId: member.guild.id, roleIds: unsafe.map((role) => role.id) },
      'Autorole skipped: role has staff permissions',
    );
  }
  const assignable = roles.filter((role) => isSafeAssignableRole(role)).map((role) => role.id);
  if (assignable.length === 0) return;
  await member.roles
    .add(assignable, 'Autorole on join')
    .catch((err: unknown) => ctx.logger.warn({ err, guildId: member.guild.id }, 'Autorole failed'));
}

/** Send the configured leave message for a departing member. */
export async function handleMemberLeave(
  member: GuildMember | PartialGuildMember,
  ctx: BotContext,
): Promise<void> {
  if (!(await ctx.config.isEnabled(member.guild.id, 'WELCOME'))) return;
  const config = await ctx.config.getConfig(member.guild.id, 'WELCOME');
  if (!config.leaveChannelId || !config.leaveMessage.trim()) return;

  const channel = await guildTextChannel(member.guild, config.leaveChannelId);
  if (channel) {
    const content = applyPlaceholders(config.leaveMessage, member);
    // Role / @everyone pings in the template work only as far as whoever last
    // saved the Welcome settings could ping themselves (lib/authoredMentions).
    // Judged on the saved template, so a member or server name can't add one.
    const allowedMentions = await allowedMentionsForAuthor(
      member.guild,
      channel,
      config.leaveMessage,
      () => moduleConfigAuthor(member.guild.id, 'WELCOME'),
    );
    await channel
      .send({ content, allowedMentions })
      .catch((err: unknown) =>
        ctx.logger.warn({ err, guildId: member.guild.id }, 'Leave send failed'),
      );
  }
}

/** Thank a member who just started boosting (WELCOME module's boost channel). */
export async function handleBoost(member: GuildMember, ctx: BotContext): Promise<void> {
  if (!(await ctx.config.isEnabled(member.guild.id, 'WELCOME'))) return;
  const config = await ctx.config.getConfig(member.guild.id, 'WELCOME');
  if (!config.boostChannelId || !config.boostMessage.trim()) return;
  const channel = await fetchSendableChannel(member, config.boostChannelId);
  if (!channel) return;
  await channel
    .send({
      content: applyPlaceholders(config.boostMessage, member),
      allowedMentions: { users: [member.id] },
    })
    .catch((err: unknown) =>
      ctx.logger.warn({ err, guildId: member.guild.id }, 'Boost thanks failed'),
    );
}
