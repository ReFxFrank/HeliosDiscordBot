/**
 * Fixed-window allowances in Redis for things that cost real resources
 * (uploads that fill the disk, Amazon Polly previews that spend the month's
 * characters). Unlike the general mutation limiter these fail CLOSED: when
 * Redis can't be reached the caller refuses, because a limit that can't be
 * counted can't be kept.
 */

/** The Redis calls an allowance needs (ioredis has them). */
export interface AllowanceStore {
  incrby(key: string, increment: number): Promise<number>;
  decrby(key: string, decrement: number): Promise<number>;
  expire(key: string, seconds: number): Promise<number>;
}

export interface Allowance {
  /** Key prefix, e.g. `upload:bytes:user:<id>`; the window number is appended. */
  key: string;
  /** Most allowed per window (bytes, calls…). */
  limit: number;
  windowSeconds: number;
  /** How much this use takes (1 for a call, the size for bytes). */
  amount?: number;
}

/** The Redis key an allowance counts under right now. */
export function allowanceKey(allowance: Allowance, now = Date.now()): string {
  return `${allowance.key}:${Math.floor(now / (allowance.windowSeconds * 1000))}`;
}

/**
 * Takes each allowance's amount. When any would go over its limit, all are
 * given back and the index of the first one that's used up is returned;
 * null means everything was taken. Throws when Redis does (nothing is left
 * counted that can be given back).
 */
export async function takeAllowances(
  store: AllowanceStore,
  allowances: readonly Allowance[],
  now = Date.now(),
): Promise<number | null> {
  const taken: { key: string; amount: number }[] = [];
  const giveBack = () =>
    Promise.all(taken.map((t) => store.decrby(t.key, t.amount).catch(() => undefined)));
  try {
    for (const [index, allowance] of allowances.entries()) {
      const amount = Math.max(0, Math.ceil(allowance.amount ?? 1));
      const key = allowanceKey(allowance, now);
      const total = await store.incrby(key, amount);
      taken.push({ key, amount });
      // First use in this window: expire a little after it ends.
      if (total === amount) {
        await store.expire(key, allowance.windowSeconds + 60).catch(() => undefined);
      }
      if (total > allowance.limit) {
        await giveBack();
        return index;
      }
    }
  } catch (err) {
    await giveBack();
    throw err;
  }
  return null;
}

/** Gives back what `takeAllowances` took (the work didn't happen after all). */
export async function giveBackAllowances(
  store: AllowanceStore,
  allowances: readonly Allowance[],
  now = Date.now(),
): Promise<void> {
  await Promise.all(
    allowances.map((a) =>
      store
        .decrby(allowanceKey(a, now), Math.max(0, Math.ceil(a.amount ?? 1)))
        .catch(() => undefined),
    ),
  );
}

/** A whole number ≥ 0 from the environment, else the default. */
export function envLimit(raw: string | undefined, fallback: number): number {
  const value = raw?.trim().replace(/[_,]/g, '');
  if (!value || !/^\d+$/.test(value)) return fallback;
  return Math.min(Number(value), Number.MAX_SAFE_INTEGER);
}
