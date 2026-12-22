/** The lily pad that stands for the time a waiting message has left. */

/**
 * Seconds left, read back from the row's own words ("expires in 4m 30s", see
 * ttsQueueExpires), so the page is sent nothing more. Null when there is no
 * clock on the row.
 */
export function secondsLeft(expires: string | null): number | null {
  if (!expires) return null;
  if (expires === 'expiring now') return 0;
  const found = /^expires in (?:(\d+)m)? ?(?:(\d+)s)?$/.exec(expires);
  if (!found || (!found[1] && !found[2])) return null;
  return Number(found[1] ?? 0) * 60 + Number(found[2] ?? 0);
}

/**
 * A pad seen from above, centred in a box of 2c with radius r. `share` is how
 * much time is left (1 to 0): the notch at the top opens as it goes.
 */
export function lily(share: number, c: number, r: number): { pad: string; veins: string } {
  const notch = 13 + (1 - Math.min(1, Math.max(0, share))) * 155;
  const point = (degrees: number, k = 1) => {
    const t = ((degrees - 90) * Math.PI) / 180;
    return `${(c + r * k * Math.cos(t)).toFixed(1)} ${(c + r * k * Math.sin(t)).toFixed(1)}`;
  };
  const veins = [36, 72, 108, 144, 180, 216, 252, 288, 324]
    .filter((d) => d > notch + 9 && d < 351 - notch)
    .map((d) => `M${point(d, 0.3)} L${point(d, 0.86)}`)
    .join('');
  return {
    pad: `M${c} ${c} L${point(notch)} A${r} ${r} 0 ${notch < 90 ? 1 : 0} 1 ${point(360 - notch)} Z`,
    veins: veins || 'M0 0',
  };
}
