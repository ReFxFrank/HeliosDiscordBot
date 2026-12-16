import { describe, expect, it } from 'vitest';
import {
  hiddenPendingNote,
  isRedemptionId,
  redemptionChecking,
  refundConfirmText,
  refundReasonLabel,
  resolvedByLabel,
  viewerLabel,
} from './twitch-rewards';

describe('Rewards queue helpers', () => {
  it('accepts only cuid-shaped redemption ids', () => {
    expect(isRedemptionId('cm0000000000000000000001')).toBe(true);
    expect(isRedemptionId('x; drop')).toBe(false);
    expect(isRedemptionId('CM0000000000000000000001')).toBe(false);
    expect(isRedemptionId('short')).toBe(false);
    expect(isRedemptionId(42)).toBe(false);
  });

  it('names the viewer, with the login when the display name differs', () => {
    expect(viewerLabel('TheSleepyFroggo', 'thesleepyfroggo')).toBe('TheSleepyFroggo');
    expect(viewerLabel('カエル', 'kaeru')).toBe('カエル (kaeru)');
  });

  it('says who resolved a redemption', () => {
    expect(resolvedByLabel(null)).toBeNull();
    expect(resolvedByLabel('auto')).toBe('Skipped the queue');
    expect(resolvedByLabel('dashboard:123')).toBe('Dashboard');
    expect(resolvedByLabel('bot')).toBe('Refunded by the bot');
    expect(resolvedByLabel('x'.repeat(60))).toHaveLength(40);
  });

  it('marks web redemptions the bot hasn’t checked yet', () => {
    expect(redemptionChecking({ source: 'WEB', screenedAt: null, status: 'PENDING' })).toBe(true);
    // Skips the queue (done at once) but still unchecked.
    expect(redemptionChecking({ source: 'WEB', screenedAt: null, status: 'DONE' })).toBe(true);
    expect(redemptionChecking({ source: 'WEB', screenedAt: new Date(), status: 'PENDING' })).toBe(false);
    expect(redemptionChecking({ source: 'WEB', screenedAt: null, status: 'REFUNDED' })).toBe(false);
    expect(redemptionChecking({ source: 'CHAT', screenedAt: null, status: 'PENDING' })).toBe(false);
  });

  it('says why the bot refunded one, plainly for the streamer', () => {
    expect(refundReasonLabel('blocked')).toBe('Blocked text');
    expect(refundReasonLabel('banned')).toBe('Banned or timed out');
    expect(refundReasonLabel('stream_ended')).toBe('Stream ended first');
    expect(refundReasonLabel('not_processed')).toBe('Not checked in time');
    expect(refundReasonLabel('unchecked')).toBe('Ban check unavailable (reconnect the broadcaster)');
    // A mod's refund already says "Dashboard".
    expect(refundReasonLabel('mod')).toBeNull();
    expect(refundReasonLabel(null)).toBeNull();
    expect(refundReasonLabel('<script>')).toBeNull();
  });

  it('asks before a refund only when there are points to give back', () => {
    expect(refundConfirmText({ displayName: 'Viewer', cost: 1500 }, 'Ribbits')).toBe(
      'Refund Viewer? They get 1,500 Ribbits back.',
    );
    expect(refundConfirmText({ displayName: 'Viewer', cost: 0 }, 'Ribbits')).toBeNull();
  });

  it('says when older waiting redemptions aren’t listed', () => {
    expect(hiddenPendingNote(40, 40)).toBeNull();
    expect(hiddenPendingNote(100, 101)).toBe(
      'Showing the newest 100. 1 older one is still waiting: resolve these to see them.',
    );
    expect(hiddenPendingNote(100, 1340)).toBe(
      'Showing the newest 100. 1,240 older ones are still waiting: resolve these to see them.',
    );
  });
});
