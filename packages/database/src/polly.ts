import { createHash, createHmac } from 'node:crypto';

/**
 * Amazon Polly (standard voices) for Twitch TTS, called with the instance's own
 * AWS key. Hand-rolled SigV4 so there's no AWS SDK dependency. Server-only.
 *
 * Secrets: the access key id and secret never appear in errors, logs or return
 * values; `PollyError` messages are scrubbed of both before they're built.
 */

type Env = Readonly<Record<string, string | undefined>>;

export const POLLY_DEFAULT_REGION = 'us-east-1';
export const POLLY_DEFAULT_MONTHLY_CHAR_LIMIT = 1_000_000;
/** Polly returns raw PCM at this rate; we wrap it in a WAV header. */
export const POLLY_SAMPLE_RATE = 16_000;

export interface PollyCredentials {
  accessKeyId: string;
  secretAccessKey: string;
  region: string;
  /** Characters per month (UTC) across the instance; always > 0 here. */
  monthlyCharLimit: number;
}

const REGION_RE = /^[a-z]{2}(?:-[a-z]+)+-\d{1,2}$/;

/**
 * `AWS_POLLY_MONTHLY_CHAR_LIMIT`: 1,000,000 when unset or blank; 0 turns Polly
 * off. A value that isn't a whole number (after dropping `_` and `,`) also
 * turns Polly off, rather than silently allowing far more than was meant.
 */
export function pollyMonthlyCharLimit(env: Env = process.env): number {
  const raw = env.AWS_POLLY_MONTHLY_CHAR_LIMIT?.trim().replace(/[_,]/g, '');
  if (!raw) return POLLY_DEFAULT_MONTHLY_CHAR_LIMIT;
  if (!/^\d+$/.test(raw)) return 0;
  return Math.min(Number(raw), Number.MAX_SAFE_INTEGER);
}

/**
 * The AWS key for Polly, or null when it isn't set (either half missing or
 * blank) or the monthly limit is 0. The returned object prints and serializes
 * without its secrets, in case someone logs it by mistake.
 */
export function pollyCredentials(env: Env = process.env): PollyCredentials | null {
  const accessKeyId = env.AWS_POLLY_ACCESS_KEY_ID?.trim();
  const secretAccessKey = env.AWS_POLLY_SECRET_ACCESS_KEY?.trim();
  if (!accessKeyId || !secretAccessKey) return null;
  const monthlyCharLimit = pollyMonthlyCharLimit(env);
  if (monthlyCharLimit <= 0) return null;
  const region = env.AWS_POLLY_REGION?.trim().toLowerCase();
  const creds: PollyCredentials = {
    accessKeyId,
    secretAccessKey,
    region: region && REGION_RE.test(region) ? region : POLLY_DEFAULT_REGION,
    monthlyCharLimit,
  };
  const redacted = () => ({
    accessKeyId: '[redacted]',
    secretAccessKey: '[redacted]',
    region: creds.region,
    monthlyCharLimit,
  });
  Object.defineProperties(creds, {
    toJSON: { value: redacted, enumerable: false },
    [Symbol.for('nodejs.util.inspect.custom')]: { value: redacted, enumerable: false },
  });
  return creds;
}

// ── SigV4 ───────────────────────────────────────────────────────────────────

const sha256Hex = (data: string | Uint8Array) => createHash('sha256').update(data).digest('hex');
const hmac = (key: string | Buffer, data: string) =>
  createHmac('sha256', key).update(data).digest();

/** RFC 3986 encoding as SigV4 wants it: everything but A-Z a-z 0-9 - _ . ~ */
function uriEncode(value: string): string {
  return encodeURIComponent(value).replace(
    /[!'()*]/g,
    (c) => `%${c.charCodeAt(0).toString(16).toUpperCase()}`,
  );
}

/** `YYYYMMDDTHHMMSSZ` for a date (UTC). */
export function awsAmzDate(date: Date = new Date()): string {
  return date.toISOString().replace(/[:-]|\.\d{3}/g, '');
}

export interface AwsV4SignInput {
  method: string;
  /** e.g. `polly.us-east-1.amazonaws.com` (always signed as `host`). */
  host: string;
  /** Absolute path, plain (unreserved characters and `/` only), e.g. `/v1/speech`. */
  path: string;
  query?: Readonly<Record<string, string>>;
  /** Extra headers to sign and send (e.g. content-type). */
  headers?: Readonly<Record<string, string>>;
  body?: string | Uint8Array;
  service: string;
  region: string;
  accessKeyId: string;
  secretAccessKey: string;
  /** Request time, `YYYYMMDDTHHMMSSZ` (see `awsAmzDate`). */
  amzDate: string;
  /** Also send and sign `x-amz-content-sha256` (default true). */
  signContentSha256?: boolean;
}

/**
 * Signs a request with AWS Signature Version 4 and returns the headers to add:
 * `authorization`, `x-amz-date` and (unless turned off) `x-amz-content-sha256`.
 * Pure: the same input always gives the same output.
 */
export function signAwsV4(input: AwsV4SignInput): Record<string, string> {
  if (!/^\d{8}T\d{6}Z$/.test(input.amzDate)) throw new Error('amzDate must be YYYYMMDDTHHMMSSZ');
  const payloadHash = sha256Hex(input.body ?? '');
  const signContentSha256 = input.signContentSha256 ?? true;

  const headers = new Map<string, string>();
  for (const [name, value] of Object.entries(input.headers ?? {})) {
    headers.set(name.toLowerCase(), value);
  }
  headers.set('host', input.host);
  headers.set('x-amz-date', input.amzDate);
  if (signContentSha256) headers.set('x-amz-content-sha256', payloadHash);
  const names = [...headers.keys()].sort();
  const canonicalHeaders = names
    .map((name) => `${name}:${(headers.get(name) ?? '').trim().replace(/\s+/g, ' ')}\n`)
    .join('');
  const signedHeaders = names.join(';');

  const canonicalPath =
    (input.path || '/')
      .split('/')
      .map((segment) => uriEncode(segment))
      .join('/') || '/';
  const canonicalQuery = Object.entries(input.query ?? {})
    .map(([k, v]) => [uriEncode(k), uriEncode(v)] as const)
    .sort(([ak, av], [bk, bv]) => (ak < bk ? -1 : ak > bk ? 1 : av < bv ? -1 : av > bv ? 1 : 0))
    .map(([k, v]) => `${k}=${v}`)
    .join('&');

  const canonicalRequest = [
    input.method.toUpperCase(),
    canonicalPath,
    canonicalQuery,
    canonicalHeaders,
    signedHeaders,
    payloadHash,
  ].join('\n');

  const day = input.amzDate.slice(0, 8);
  const scope = `${day}/${input.region}/${input.service}/aws4_request`;
  const stringToSign = ['AWS4-HMAC-SHA256', input.amzDate, scope, sha256Hex(canonicalRequest)].join(
    '\n',
  );
  const signingKey = hmac(
    hmac(hmac(hmac(`AWS4${input.secretAccessKey}`, day), input.region), input.service),
    'aws4_request',
  );
  const signature = createHmac('sha256', signingKey).update(stringToSign).digest('hex');

  const out: Record<string, string> = {
    authorization: `AWS4-HMAC-SHA256 Credential=${input.accessKeyId}/${scope}, SignedHeaders=${signedHeaders}, Signature=${signature}`,
    'x-amz-date': input.amzDate,
  };
  if (signContentSha256) out['x-amz-content-sha256'] = payloadHash;
  return out;
}

// ── Audio ───────────────────────────────────────────────────────────────────

/** Wraps raw signed little-endian PCM in a 44-byte RIFF/WAVE header. */
export function pcmToWav(
  pcm: Uint8Array,
  sampleRate: number = POLLY_SAMPLE_RATE,
  channels = 1,
  bitsPerSample = 16,
): Buffer {
  const blockAlign = channels * (bitsPerSample / 8);
  const header = Buffer.alloc(44);
  header.write('RIFF', 0, 'ascii');
  header.writeUInt32LE(36 + pcm.length, 4);
  header.write('WAVE', 8, 'ascii');
  header.write('fmt ', 12, 'ascii');
  header.writeUInt32LE(16, 16); // fmt chunk size
  header.writeUInt16LE(1, 20); // PCM
  header.writeUInt16LE(channels, 22);
  header.writeUInt32LE(sampleRate, 24);
  header.writeUInt32LE(sampleRate * blockAlign, 28); // byte rate
  header.writeUInt16LE(blockAlign, 32);
  header.writeUInt16LE(bitsPerSample, 34);
  header.write('data', 36, 'ascii');
  header.writeUInt32LE(pcm.length, 40);
  return Buffer.concat([header, pcm]);
}

// ── Text ────────────────────────────────────────────────────────────────────

/** Escapes text for use inside SSML. */
export function escapeXml(text: string): string {
  return text.replace(/[&<>"']/g, (c) =>
    c === '&' ? '&amp;' : c === '<' ? '&lt;' : c === '>' ? '&gt;' : c === '"' ? '&quot;' : '&apos;',
  );
}

/** Speed (1 = normal) → Polly prosody rate in percent, 70–150. */
export function pollyRate(speed: number): number {
  if (!Number.isFinite(speed)) return 100;
  return Math.min(150, Math.max(70, Math.round(speed * 100)));
}

/** The Text/TextType Polly gets: plain text at normal speed, else escaped SSML. */
export function pollySpeechText(
  text: string,
  speed: number,
): { Text: string; TextType: 'text' | 'ssml' } {
  const rate = pollyRate(speed);
  if (rate === 100) return { Text: text, TextType: 'text' };
  return {
    Text: `<speak><prosody rate="${rate}%">${escapeXml(text)}</prosody></speak>`,
    TextType: 'ssml',
  };
}

/** Characters Polly bills for `text` (the spoken text, not the SSML around it). */
export function pollyUsageChars(text: string): number {
  return text.length;
}

// ── Errors ──────────────────────────────────────────────────────────────────

/** A failed Polly call. `status` 0 = never sent (not configured, bad voice). */
export class PollyError extends Error {
  constructor(
    readonly status: number,
    /** AWS error type such as `InvalidSignatureException`. */
    readonly code: string,
    /** AWS's message, scrubbed of credentials and cut short. */
    readonly awsMessage = '',
  ) {
    super(
      `Amazon Polly ${status ? `returned ${status}` : 'failed'} (${code})${awsMessage ? `: ${awsMessage}` : ''}`,
    );
    this.name = 'PollyError';
  }
}

/** Removes anything that could be a credential from text AWS sent back. */
function scrub(text: string, secrets: readonly string[]): string {
  let out = text;
  for (const secret of secrets) {
    if (secret) out = out.split(secret).join('[redacted]');
  }
  out = out
    .replace(/\b(?:AKIA|ASIA)[A-Z0-9]{12,}\b/g, '[redacted]')
    .replace(/\b[A-Za-z0-9/+=]{40}\b/g, '[redacted]');
  // Signature mismatch messages can carry the canonical request; drop it.
  out = out.split(/The Canonical String|The String-to-Sign/)[0] ?? '';
  out = out.split(/\r?\n/)[0] ?? '';
  out = out.trim();
  return out.length > 200 ? `${out.slice(0, 199)}…` : out;
}

/**
 * Builds the `PollyError` for a non-2xx response from its status, the
 * `x-amzn-ErrorType` header and the body (JSON `__type`/`message`).
 */
export function pollyErrorFromResponse(
  status: number,
  errorTypeHeader: string | null,
  body: string,
  secrets: readonly string[] = [],
): PollyError {
  let type = errorTypeHeader ?? '';
  let message = '';
  try {
    const json = JSON.parse(body) as Record<string, unknown>;
    if (!type && typeof json.__type === 'string') type = json.__type;
    const msg = json.message ?? json.Message;
    if (typeof msg === 'string') message = msg;
  } catch {
    // Not JSON (a proxy page, an empty body): no message.
  }
  // "ns#Type" or "Type:http://..." → "Type".
  const code = type.split('#').pop()?.split(':')[0]?.trim() ?? '';
  return new PollyError(
    status,
    /^[A-Za-z0-9_.]{1,100}$/.test(code) ? code : 'UnknownError',
    scrub(message, secrets),
  );
}

const AUTH_ERRORS = new Set([
  'UnrecognizedClientException',
  'InvalidSignatureException',
  'InvalidClientTokenId',
  'IncompleteSignature',
  'AccessDeniedException',
  'MissingAuthenticationToken',
  'SignatureDoesNotMatch',
  'ExpiredTokenException',
]);

/** A short plain message for the dashboard and logs (never includes the key). */
export function describePollyError(err: unknown): string {
  if (err instanceof PollyError) {
    if (err.code === 'NotConfigured') return 'No AWS key is set';
    // "Signature expired: … is now earlier than …" / "Signature not yet current: …"
    if (
      err.code === 'InvalidSignatureException' &&
      /signature expired|not yet current|clock|time|date/i.test(err.awsMessage)
    ) {
      return "AWS rejected the request (check the server's clock)";
    }
    // Accounts made with AWS's newer sign-up are "projects" that may only use
    // their own region (e.g. us-east-2): any other region gets this deny,
    // however good the key is.
    if (/service control policy/i.test(err.awsMessage)) {
      return "AWS blocks Polly in this region (set AWS_POLLY_REGION to the account's region)";
    }
    if (AUTH_ERRORS.has(err.code) || err.status === 401 || err.status === 403) {
      return 'AWS rejected the key';
    }
    if (err.status === 429 || /Throttl/i.test(err.code)) return 'AWS is busy (too many requests)';
    if (err.status >= 500) return 'Amazon Polly is having problems';
    return "Amazon Polly couldn't read that";
  }
  if (err instanceof Error && (err.name === 'AbortError' || err.name === 'TimeoutError')) {
    return 'Amazon Polly took too long';
  }
  return "AWS isn't reachable";
}

/**
 * Whether a failed Polly call certainly wasn't billed, so its reserved
 * characters can go back on the monthly counter: it was never sent (status 0)
 * or AWS refused it (4xx/5xx). Anything else (a timeout, a dropped connection,
 * a body cut off or empty after AWS answered 200) may have been billed, so the
 * reservation stays: counting too much is the safe side of the limit.
 */
export function pollyErrorUnbilled(err: unknown): boolean {
  return err instanceof PollyError && (err.status === 0 || err.status >= 400);
}

// ── Calls ───────────────────────────────────────────────────────────────────

function requireCreds(env: Env): PollyCredentials {
  const creds = pollyCredentials(env);
  if (!creds) throw new PollyError(0, 'NotConfigured');
  return creds;
}

async function pollyFetch(
  creds: PollyCredentials,
  request: {
    method: 'GET' | 'POST';
    path: string;
    query?: Record<string, string>;
    body?: string;
    signal?: AbortSignal;
  },
): Promise<Response> {
  const host = `polly.${creds.region}.amazonaws.com`;
  const headers: Record<string, string> = request.body
    ? { 'content-type': 'application/json' }
    : {};
  const signed = signAwsV4({
    method: request.method,
    host,
    path: request.path,
    query: request.query,
    headers,
    body: request.body ?? '',
    service: 'polly',
    region: creds.region,
    accessKeyId: creds.accessKeyId,
    secretAccessKey: creds.secretAccessKey,
    amzDate: awsAmzDate(),
  });
  const search = Object.entries(request.query ?? {})
    .map(([k, v]) => `${uriEncode(k)}=${uriEncode(v)}`)
    .join('&');
  const res = await fetch(`https://${host}${request.path}${search ? `?${search}` : ''}`, {
    method: request.method,
    headers: { ...headers, ...signed },
    body: request.body,
    signal: request.signal,
  });
  if (!res.ok) {
    const text = await res.text().catch(() => '');
    throw pollyErrorFromResponse(
      res.status,
      res.headers.get('x-amzn-errortype'),
      text.slice(0, 4000),
      [creds.accessKeyId, creds.secretAccessKey],
    );
  }
  return res;
}

/**
 * Speaks `text` with a Polly standard voice (VoiceId such as `Brian`) and
 * returns a 16 kHz mono 16-bit WAV. Throws `PollyError` (not configured, AWS
 * error) or the fetch error (network, abort via `signal`).
 */
export async function pollySynthesize(options: {
  text: string;
  voiceId: string;
  speed: number;
  signal?: AbortSignal;
  env?: Env;
}): Promise<Buffer> {
  const creds = requireCreds(options.env ?? process.env);
  if (!/^[A-Z][A-Za-z]{1,30}$/.test(options.voiceId)) throw new PollyError(0, 'InvalidVoice');
  const { Text, TextType } = pollySpeechText(options.text, options.speed);
  const body = JSON.stringify({
    Engine: 'standard',
    OutputFormat: 'pcm',
    SampleRate: String(POLLY_SAMPLE_RATE),
    Text,
    TextType,
    VoiceId: options.voiceId,
  });
  const res = await pollyFetch(creds, {
    method: 'POST',
    path: '/v1/speech',
    body,
    signal: options.signal,
  });
  const pcm = Buffer.from(await res.arrayBuffer());
  if (pcm.length < 2) throw new PollyError(res.status, 'EmptyAudio');
  // 16-bit samples: drop a stray trailing byte rather than misalign the WAV.
  return pcmToWav(pcm.length % 2 ? pcm.subarray(0, pcm.length - 1) : pcm, POLLY_SAMPLE_RATE);
}

/**
 * Lists the standard voices (free) to check the key works. Resolves when AWS
 * accepted the key; throws like `pollySynthesize` otherwise.
 */
export async function pollyDescribeVoices(
  options: { signal?: AbortSignal; env?: Env } = {},
): Promise<void> {
  const creds = requireCreds(options.env ?? process.env);
  const res = await pollyFetch(creds, {
    method: 'GET',
    path: '/v1/voices',
    query: { Engine: 'standard' },
    signal: options.signal,
  });
  await res.arrayBuffer();
}
