import { beforeEach, describe, expect, it, vi } from 'vitest';

/**
 * The Rewards queue's Done and Refund buttons: access is checked first, the
 * redemption is resolved with the server's id (one conditional update in the
 * database helper), and only a change that happened is logged.
 */

const db = vi.hoisted(() => ({
  resolveRedemption: vi.fn(),
  redemptionBeingChecked: vi.fn(async () => false),
  modLog: vi.fn(async () => ({})),
  signOutAllViewers: vi.fn(async () => 1_765_900_000_000),
}));
const assertCanManage = vi.hoisted(() => vi.fn(async () => undefined));
const writeAuditLog = vi.hoisted(() => vi.fn(async () => undefined));

vi.mock('next/cache', () => ({ revalidatePath: vi.fn() }));
vi.mock('@refx/database', () => ({
  resolveRedemption: db.resolveRedemption,
  redemptionBeingChecked: db.redemptionBeingChecked,
  signOutAllViewers: db.signOutAllViewers,
  prisma: { twitchModLog: { create: db.modLog } },
}));
vi.mock('./auth-guards', () => ({
  requireSession: vi.fn(async () => ({ user: { id: 'manager' } })),
  assertCanManage,
}));
vi.mock('./audit', () => ({ writeAuditLog }));

import { rewardQueueAction, signOutAllViewersAction } from './twitch-rewards-actions';

const ID = 'cm0000000000000000000001';
const RESOLVED = {
  id: ID,
  rewardTitle: 'Choose My Survivor',
  cost: 1500,
  userId: '42',
  login: 'viewer',
  displayName: 'Viewer',
  input: 'Meg',
  balance: 1500,
  refunded: 1500,
};

beforeEach(() => {
  db.resolveRedemption.mockReset();
  db.modLog.mockClear();
  assertCanManage.mockClear();
  writeAuditLog.mockClear();
});

describe('rewardQueueAction', () => {
  it('checks access, then refunds through the conditional update', async () => {
    db.resolveRedemption.mockResolvedValue(RESOLVED);
    await expect(rewardQueueAction('guild-1', ID, 'refund')).resolves.toEqual({ ok: true });
    expect(assertCanManage).toHaveBeenCalledWith({ user: { id: 'manager' } }, 'guild-1');
    expect(db.resolveRedemption).toHaveBeenCalledWith({
      guildId: 'guild-1',
      id: ID,
      status: 'REFUNDED',
      by: 'dashboard:manager',
      pointsMax: 2_000_000_000,
    });
    expect(writeAuditLog).toHaveBeenCalledWith(
      expect.objectContaining({
        guildId: 'guild-1',
        action: 'twitch.rewards.refund',
        after: expect.objectContaining({ status: 'REFUNDED', refunded: 1500 }),
      }),
    );
    expect(db.modLog).toHaveBeenCalledWith({
      data: expect.objectContaining({
        guildId: 'guild-1',
        kind: 'reward',
        action: 'refund',
        detail: 'Refunded: Choose My Survivor “Meg” (+1,500 back)',
      }),
    });
  });

  it('marks one done', async () => {
    db.resolveRedemption.mockResolvedValue({ ...RESOLVED, balance: null, refunded: 0 });
    await expect(rewardQueueAction('guild-1', ID, 'done')).resolves.toEqual({ ok: true });
    expect(db.resolveRedemption).toHaveBeenCalledWith(
      expect.objectContaining({ status: 'DONE', onlyScreened: true }),
    );
    expect(writeAuditLog).toHaveBeenCalledWith(
      expect.objectContaining({ after: expect.objectContaining({ refunded: 0 }) }),
    );
  });

  it('logs what really went back when the points cap cut the refund', async () => {
    db.resolveRedemption.mockResolvedValue({ ...RESOLVED, balance: 2_000_000_000, refunded: 400 });
    await expect(rewardQueueAction('guild-1', ID, 'refund')).resolves.toEqual({ ok: true });
    expect(writeAuditLog).toHaveBeenCalledWith(
      expect.objectContaining({ after: expect.objectContaining({ cost: 1500, refunded: 400 }) }),
    );
    expect(db.modLog).toHaveBeenCalledWith({
      data: expect.objectContaining({
        detail: 'Refunded: Choose My Survivor “Meg” (+400 back, not 1,500: points cap)',
      }),
    });
  });

  it('still succeeds, and reports it on the server, when a log write fails', async () => {
    const errors = vi.spyOn(console, 'error').mockImplementation(() => undefined);
    db.resolveRedemption.mockResolvedValue(RESOLVED);
    writeAuditLog.mockRejectedValueOnce(new Error('db down') as never);
    await expect(rewardQueueAction('guild-1', ID, 'refund')).resolves.toEqual({ ok: true });
    expect(errors).toHaveBeenCalledWith(
      'Reward audit log write failed',
      expect.objectContaining({ guildId: 'guild-1', id: ID }),
    );
    errors.mockRestore();
  });

  it('says so (and logs nothing) when it was already resolved', async () => {
    db.resolveRedemption.mockResolvedValue(null);
    await expect(rewardQueueAction('guild-1', ID, 'refund')).resolves.toEqual({
      ok: false,
      error: 'That redemption isn’t waiting any more.',
    });
    expect(writeAuditLog).not.toHaveBeenCalled();
    expect(db.modLog).not.toHaveBeenCalled();
  });

  it('won’t mark a web redemption done while the bot is still checking it', async () => {
    db.resolveRedemption.mockResolvedValue(null);
    db.redemptionBeingChecked.mockResolvedValueOnce(true);
    await expect(rewardQueueAction('guild-1', ID, 'done')).resolves.toEqual({
      ok: false,
      error: 'The bot is still checking that web redemption. Try again in a few seconds.',
    });
    expect(db.redemptionBeingChecked).toHaveBeenCalledWith('guild-1', ID);
    expect(writeAuditLog).not.toHaveBeenCalled();
    // A refund never waits for the check.
    db.resolveRedemption.mockResolvedValue(RESOLVED);
    await rewardQueueAction('guild-1', ID, 'refund');
    expect(db.resolveRedemption).toHaveBeenLastCalledWith(
      expect.not.objectContaining({ onlyScreened: true }),
    );
  });

  it('refuses unknown actions and ids before touching the database', async () => {
    await expect(rewardQueueAction('guild-1', ID, 'delete' as never)).resolves.toMatchObject({
      ok: false,
    });
    await expect(rewardQueueAction('guild-1', 'x; drop', 'done')).resolves.toMatchObject({
      ok: false,
    });
    expect(db.resolveRedemption).not.toHaveBeenCalled();
  });

  it('stops when the user can’t manage the server', async () => {
    assertCanManage.mockRejectedValueOnce(new Error('forbidden'));
    await expect(rewardQueueAction('guild-2', ID, 'refund')).rejects.toThrow('forbidden');
    expect(db.resolveRedemption).not.toHaveBeenCalled();
  });
});

describe('signOutAllViewersAction', () => {
  it('checks access, then moves this server’s session epoch and logs it', async () => {
    await expect(signOutAllViewersAction('guild-1')).resolves.toEqual({ ok: true });
    expect(assertCanManage).toHaveBeenCalledWith({ user: { id: 'manager' } }, 'guild-1');
    expect(db.signOutAllViewers).toHaveBeenCalledWith('guild-1', 'dashboard:manager');
    expect(writeAuditLog).toHaveBeenCalledWith(
      expect.objectContaining({ guildId: 'guild-1', action: 'twitch.rewards.viewers.signout' }),
    );
  });

  it('does nothing for someone who can’t manage the server', async () => {
    db.signOutAllViewers.mockClear();
    assertCanManage.mockRejectedValueOnce(new Error('forbidden'));
    await expect(signOutAllViewersAction('guild-1')).rejects.toThrow('forbidden');
    expect(db.signOutAllViewers).not.toHaveBeenCalled();
  });
});
