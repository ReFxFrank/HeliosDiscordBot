import { describe, expect, it, vi } from 'vitest';
import { gateComponent, type RoutedInteraction } from './component';
import type { BotContext } from './context';

function interaction() {
  return {
    inGuild: () => true,
    guildId: 'g1',
    locale: 'en-US',
    reply: vi.fn(async () => undefined),
  };
}

const ctx = (enabled: boolean) =>
  ({ config: { isEnabled: vi.fn(async () => enabled) } }) as unknown as BotContext;
const parsed = { module: 'poll', action: 'vote', args: [] };

describe('gateComponent', () => {
  it('passes the handler straight through when no module is required', () => {
    const handle = vi.fn();
    expect(gateComponent({ module: 'x', handle })).toBe(handle);
  });

  it('runs the handler when the module is on', async () => {
    const handle = vi.fn();
    const i = interaction();
    await gateComponent({ module: 'poll', requiresModule: 'POLLS', handle })(
      i as unknown as RoutedInteraction,
      parsed,
      ctx(true),
    );
    expect(handle).toHaveBeenCalledOnce();
    expect(i.reply).not.toHaveBeenCalled();
  });

  it('stops old buttons once the module is switched off', async () => {
    const handle = vi.fn();
    const i = interaction();
    const c = ctx(false);
    await gateComponent({ module: 'poll', requiresModule: 'POLLS', handle })(
      i as unknown as RoutedInteraction,
      parsed,
      c,
    );
    expect(handle).not.toHaveBeenCalled();
    expect(c.config.isEnabled).toHaveBeenCalledWith('g1', 'POLLS');
    expect(i.reply).toHaveBeenCalledWith(
      expect.objectContaining({ content: 'That module is disabled on this server.' }),
    );
  });
});
