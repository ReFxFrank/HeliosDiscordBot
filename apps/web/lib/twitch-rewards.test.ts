import { describe, expect, it } from 'vitest';
import {
  hiddenPendingNote,
  isRedemptionId,
  refundConfirmText,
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
    expect(resolvedByLabel('x'.repeat(60))).toHaveLength(40);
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
