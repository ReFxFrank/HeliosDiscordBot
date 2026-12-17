/**
 * Strips secrets from an error report before it leaves for Sentry: session
 * cookies and Authorization headers (a dashboard session is a bearer
 * credential), overlay link keys in paths (/overlay/tts/<key>,
 * /api/tts/<key>…, which let anyone drive that overlay), and query strings
 * (OAuth codes and states, tokens). Frog Deck device keys
 * (/api/deck-device/<guildId>-<device id>-<token>) are hidden too: one lets
 * anyone press that deck. The bot has a copy of this in
 * apps/bot/src/services/sentryScrub.ts; keep the two alike.
 */

/**
 * "<guildId>-<10 character device id>-<32 character token>", a Frog Deck
 * device link key. Checked before OVERLAY_KEY, which can't match it (its 32
 * characters are followed by more token characters).
 */
const DEVICE_KEY = /\d{17,20}-[a-z0-9]{10}-[A-Za-z0-9_-]{32}(?![A-Za-z0-9_-])/g;
/** Whatever follows /api/deck-device/, even a malformed or partial key. */
const DEVICE_PATH = /(\/api\/deck-device\/)[^/?#\s"']+/g;
/** "<guildId>-<32 character token>", the secret part of every overlay link. */
const OVERLAY_KEY = /\d{17,20}-[A-Za-z0-9_-]{32}(?![A-Za-z0-9_-])/g;
/** A query parameter's value: `?code=abc` → `?code=[filtered]`. */
const QUERY_VALUE = /([?&][^=\s&#"'?]+)=[^&\s#"']*/g;
const SENSITIVE_HEADER =
  /^(cookie|set-cookie|authorization|proxy-authorization|x-[\w-]*(token|key|secret|signature)[\w-]*)$/i;

const FILTERED = '[filtered]';

/** Overlay and device keys and query values out of any text. */
export function scrubText(text: string): string {
  return text
    .replace(DEVICE_PATH, '$1[key]')
    .replace(DEVICE_KEY, '[key]')
    .replace(OVERLAY_KEY, '[key]')
    .replace(QUERY_VALUE, `$1=${FILTERED}`);
}

/** A URL or path without its query string and with overlay keys hidden. */
export function scrubUrl(url: string): string {
  const cut = url.search(/[?#]/);
  return scrubText(cut === -1 ? url : url.slice(0, cut));
}

type Loose = Record<string, unknown>;

const isRecord = (value: unknown): value is Loose =>
  typeof value === 'object' && value !== null && !Array.isArray(value);

/**
 * Headers whose value is a URL or path: the query string goes as well. Next and
 * our middleware copy the request path into several (x-pathname, next-url,
 * x-invoke-path…), so an overlay key in the path shows up in them too.
 */
const URL_HEADER =
  /^(referer|referrer|origin|location|next-url|x-pathname|x-invoke-path|x-matched-path|x-original-url|x-rewrite-url|x-forwarded-uri|x-middleware-rewrite|x-nextjs-rewrite)$/i;

/** One header value (string or list of strings), scrubbed. */
function scrubHeaderValue(name: string, value: unknown): unknown {
  if (Array.isArray(value)) return value.map((item) => scrubHeaderValue(name, item));
  if (typeof value !== 'string') return value;
  return URL_HEADER.test(name) ? scrubUrl(value) : scrubText(value);
}

/**
 * Sensitive headers are dropped whole; every other header's value is scrubbed
 * like any text (overlay keys and query values out), since any of them can
 * carry the request URL.
 */
function scrubHeaders(headers: unknown): void {
  if (!isRecord(headers)) return;
  for (const name of Object.keys(headers)) {
    headers[name] = SENSITIVE_HEADER.test(name) ? FILTERED : scrubHeaderValue(name, headers[name]);
  }
}

/** Every string in a small object tree, scrubbed in place (depth-limited). */
function scrubDeep(value: unknown, depth = 0): unknown {
  if (typeof value === 'string') return scrubText(value);
  if (depth > 6 || typeof value !== 'object' || value === null) return value;
  if (Array.isArray(value)) {
    for (let i = 0; i < value.length; i++) value[i] = scrubDeep(value[i], depth + 1);
    return value;
  }
  for (const [k, v] of Object.entries(value)) (value as Loose)[k] = scrubDeep(v, depth + 1);
  return value;
}

/** Scrubs one Sentry event (or transaction) in place and returns it. */
export function scrubSentryEvent<T>(report: T): T {
  if (!isRecord(report)) return report;
  const event: Loose = report;
  const request = event.request;
  if (isRecord(request)) {
    delete request.cookies;
    delete request.query_string;
    // Request bodies can hold anything a form sent.
    delete request.data;
    scrubHeaders(request.headers);
    if (typeof request.url === 'string') request.url = scrubUrl(request.url);
  }
  if (typeof event.transaction === 'string') event.transaction = scrubUrl(event.transaction);
  if (typeof event.message === 'string') event.message = scrubText(event.message);
  if (isRecord(event.contexts)) scrubDeep(event.contexts);
  if (isRecord(event.extra)) scrubDeep(event.extra);
  if (isRecord(event.tags)) scrubDeep(event.tags);
  const exception = event.exception;
  if (isRecord(exception) && Array.isArray(exception.values)) {
    for (const value of exception.values) {
      if (isRecord(value) && typeof value.value === 'string') value.value = scrubText(value.value);
    }
  }
  const breadcrumbs = event.breadcrumbs;
  if (Array.isArray(breadcrumbs)) {
    for (const crumb of breadcrumbs) scrubBreadcrumb(crumb);
  }
  return report;
}

/** Scrubs one breadcrumb (fetch/http ones carry URLs) in place and returns it. */
export function scrubBreadcrumb<T>(breadcrumb: T): T {
  if (!isRecord(breadcrumb)) return breadcrumb;
  const crumb: Loose = breadcrumb;
  if (typeof crumb.message === 'string') crumb.message = scrubText(crumb.message);
  const data = crumb.data;
  if (isRecord(data)) {
    for (const field of ['url', 'from', 'to']) {
      if (typeof data[field] === 'string') data[field] = scrubUrl(data[field] as string);
    }
    scrubHeaders(data.headers);
    scrubDeep(data);
  }
  return breadcrumb;
}
