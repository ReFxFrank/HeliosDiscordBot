import { Events } from 'discord.js';
import { defineEvent } from '../framework/event';
import { noteGuildLeft, publishGuildSet } from '../lib/guildSync';

export default defineEvent({
  name: Events.GuildDelete,
  async execute(ctx, guild) {
    // Off the dashboard's "bot is in this server" set first, so access ends
    // now rather than at the next refresh.
    noteGuildLeft(guild.id);
    void publishGuildSet(guild.client).catch((error) =>
      ctx.logger.warn({ err: error, guildId: guild.id }, 'Guild set publish failed'),
    );
    // Keep the row (and its config/cases) so settings survive a re-invite, but
    // stamp the departure — the dashboard hides leftAt guilds from Configure.
    // updateMany so a missing row is a no-op instead of a throw.
    await ctx.prisma.guild.updateMany({
      where: { id: guild.id },
      data: { leftAt: new Date() },
    });
    ctx.logger.info({ guildId: guild.id }, 'Removed from guild (data retained)');
  },
});
