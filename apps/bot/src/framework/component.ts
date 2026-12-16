import {
  MessageFlags,
  type MessageComponentInteraction,
  type ModalSubmitInteraction,
} from 'discord.js';
import { t, type Module } from '@refx/shared';
import type { BotContext } from './context';
import type { ParsedCustomId } from './customId';

/**
 * Interactions routed through the `module:action:arg...` custom-id scheme.
 * Modals share the registry with buttons/selects (a captcha modal belongs to
 * the same `verify` module as its buttons), so handlers that only expect
 * message components must narrow (`if (!interaction.isButton()) return;`).
 */
export type RoutedInteraction = MessageComponentInteraction | ModalSubmitInteraction;

/** Handler for a routed component or modal (`module:action:arg...`). */
export type ComponentHandler = (
  interaction: RoutedInteraction,
  parsed: ParsedCustomId,
  ctx: BotContext,
) => Promise<void> | void;

export interface ComponentModule {
  /** Custom-id module prefix this handler owns (e.g. `roles`). */
  module: string;
  /**
   * Bot module that must be switched on in the guild for these buttons to do
   * anything. Same gate slash commands get from `Command.module`: once an
   * admin turns Polls off, old poll buttons stop working too instead of
   * quietly carrying on.
   */
  requiresModule?: Module;
  handle: ComponentHandler;
}

export function defineComponent(component: ComponentModule): ComponentModule {
  return component;
}

/**
 * The handler the dispatcher actually calls: the component's own handler,
 * behind its `requiresModule` gate when it has one.
 */
export function gateComponent(component: ComponentModule): ComponentHandler {
  const required = component.requiresModule;
  if (!required) return component.handle;
  return async (interaction, parsed, ctx) => {
    if (interaction.inGuild() && !(await ctx.config.isEnabled(interaction.guildId, required))) {
      await interaction
        .reply({ content: t(interaction.locale, 'moduleDisabled'), flags: MessageFlags.Ephemeral })
        .catch(() => undefined);
      return;
    }
    await component.handle(interaction, parsed, ctx);
  };
}
