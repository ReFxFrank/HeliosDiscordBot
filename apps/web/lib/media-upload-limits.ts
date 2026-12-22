import {
  MEDIA_AUDIO_MAX_BYTES,
  MEDIA_MAX_BYTES,
  MEDIA_MUSIC_MAX_BYTES,
  MEDIA_VIDEO_MAX_BYTES,
} from '@refx/shared';
import { envLimit, type Allowance } from './usage-limits';

type Env = Readonly<Record<string, string | undefined>>;

/**
 * Limits on dashboard uploads beyond each server's own cap: how much one
 * person may upload, and how much the whole bot may hold. Uploads live in
 * Postgres, on the same disk as everything else on the server.
 */

/** Room for the multipart form around the file (boundaries, the `kind` field). */
const FORM_OVERHEAD_BYTES = 64 * 1024;

/**
 * The largest upload body read: the biggest file any kind allows (16 MiB
 * music, alert sounds and WebM videos today), plus the form. Any proxy in front of the dashboard, and
 * Next's own body limit for requests that pass through the middleware
 * (experimental.middlewareClientMaxBodySize, 10 MB unless set), must let at
 * least this much through.
 */
export const MAX_BODY_BYTES =
  Math.max(MEDIA_MAX_BYTES, MEDIA_AUDIO_MAX_BYTES, MEDIA_MUSIC_MAX_BYTES, MEDIA_VIDEO_MAX_BYTES) +
  FORM_OVERHEAD_BYTES;

const MB = 1024 * 1024;
const GB = 1024 * MB;

/** Uploads per person per hour (MEDIA_UPLOADS_PER_USER_PER_HOUR, default 30). */
export function uploadsPerUserPerHour(env: Env = process.env): number {
  return envLimit(env.MEDIA_UPLOADS_PER_USER_PER_HOUR, 30);
}

/** Bytes per person per day (MEDIA_UPLOAD_BYTES_PER_USER_PER_DAY, default 250 MB). */
export function uploadBytesPerUserPerDay(env: Env = process.env): number {
  return envLimit(env.MEDIA_UPLOAD_BYTES_PER_USER_PER_DAY, 250 * MB);
}

/** Everything every server uploaded, together (MEDIA_MAX_TOTAL_BYTES, default 5 GB). */
export function mediaMaxTotalBytes(env: Env = process.env): number {
  return envLimit(env.MEDIA_MAX_TOTAL_BYTES, 5 * GB);
}

/** One upload of `bytes` by `userId`: one call this hour, and its bytes today. */
export function uploadAllowances(
  userId: string,
  bytes: number,
  env: Env = process.env,
): Allowance[] {
  return [
    {
      key: `upload:count:user:${userId}`,
      limit: uploadsPerUserPerHour(env),
      windowSeconds: 3600,
    },
    {
      key: `upload:bytes:user:${userId}`,
      limit: uploadBytesPerUserPerDay(env),
      windowSeconds: 86_400,
      amount: bytes,
    },
  ];
}
