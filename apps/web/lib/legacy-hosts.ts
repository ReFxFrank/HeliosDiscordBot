/**
 * Old addresses that only serve the OBS overlays (LEGACY_OVERLAY_HOSTS). The
 * middleware turns everything else away there; a route the middleware doesn't
 * run for has to ask by itself. Read at run time, no imports, for both.
 */

/** A Host header without its port, lower case. */
export const hostName = (host: string | null | undefined): string =>
  (host ?? '').toLowerCase().replace(/:\d+$/, '');

export function isLegacyHost(
  host: string | null | undefined,
  env: Record<string, string | undefined> = process.env,
): boolean {
  const name = hostName(host);
  return (env.LEGACY_OVERLAY_HOSTS ?? '')
    .split(',')
    .some((entry) => entry.trim() !== '' && entry.trim().toLowerCase() === name);
}
