'use client';

import { useRef, useState } from 'react';
import { FileAudio, ImageIcon, Loader2, Music, Upload, X } from 'lucide-react';
import {
  formatBytes,
  formatBytesOver,
  MEDIA_ACCEPT,
  MEDIA_AUDIO_ACCEPT,
  MEDIA_MAX_BYTES,
  MEDIA_MUSIC_ACCEPT,
  MEDIA_MUSIC_MAX_BYTES,
  MEDIA_VIDEO_ACCEPT,
  MEDIA_VIDEO_MAX_BYTES,
} from '@refx/shared';
import { buttonClass } from './button';

/**
 * What a MediaUploadField takes:
 * - `image`: a PNG, JPEG, GIF or WebP picture
 * - `visual`: a picture, or a WebM video (transparent ones work in OBS)
 * - `sound`: an alert's MP3, OGG or WAV
 * - `music`: a raid party song, the same types and limit as a sound
 */
export type MediaUploadKind = 'image' | 'visual' | 'sound' | 'music';

/** The `kind` the upload route (/api/servers/[id]/media) understands for each field kind. */
export const MEDIA_UPLOAD_API_KIND: Readonly<Record<MediaUploadKind, string>> = {
  image: 'image',
  visual: 'visual',
  sound: 'sound',
  music: 'music',
};

/** What the file chooser offers for each kind. */
export const MEDIA_UPLOAD_ACCEPT: Readonly<Record<MediaUploadKind, string>> = {
  image: MEDIA_ACCEPT,
  visual: `${MEDIA_ACCEPT},${MEDIA_VIDEO_ACCEPT}`,
  sound: MEDIA_AUDIO_ACCEPT,
  music: MEDIA_MUSIC_ACCEPT,
};

/** The one-line description of what a kind takes, with its limits. */
export function mediaUploadHint(kind: MediaUploadKind): string {
  switch (kind) {
    case 'image':
      return `PNG, JPEG, GIF or WebP, up to ${formatBytes(MEDIA_MAX_BYTES)}.`;
    case 'visual':
      return `PNG, JPEG, GIF or WebP up to ${formatBytes(MEDIA_MAX_BYTES)}, or a WebM video up to ${formatBytes(MEDIA_VIDEO_MAX_BYTES)}.`;
    case 'sound':
      return `MP3, OGG or WAV, up to ${formatBytes(MEDIA_MUSIC_MAX_BYTES)}.`;
    case 'music':
      return `MP3, OGG or WAV, up to ${formatBytes(MEDIA_MUSIC_MAX_BYTES)} (about 7 minutes of high-quality MP3).`;
  }
}

/** True for a WebM video, by the path or URL's extension. */
export function isWebmPath(value: string): boolean {
  return /\.webm(?:$|[?#])/i.test(value);
}

function looksLikeWebm(file: { name: string; type: string }): boolean {
  return file.type === 'video/webm' || /\.webm$/i.test(file.name);
}

/**
 * Why a chosen file can't be uploaded as this kind, checked before sending it
 * (the server checks again, by the file's bytes). Null when it may go.
 */
export function mediaUploadProblem(
  kind: MediaUploadKind,
  file: { name: string; size: number; type: string },
): string | null {
  if (file.size === 0) return 'That file is empty. Choose another one.';
  const [noun, limit] =
    kind === 'sound'
      ? ['sound', MEDIA_MUSIC_MAX_BYTES]
      : kind === 'music'
        ? ['music file', MEDIA_MUSIC_MAX_BYTES]
        : kind === 'visual' && looksLikeWebm(file)
          ? ['video', MEDIA_VIDEO_MAX_BYTES]
          : ['image', MEDIA_MAX_BYTES];
  if (file.size <= limit) return null;
  const tip =
    kind === 'sound' || kind === 'music'
      ? ' Trim it, or save it as an MP3.'
      : noun === 'video'
        ? ' Make it shorter or smaller.'
        : noun === 'image' && kind === 'visual'
          ? ' Save it smaller, or use a WebM video.'
          : '';
  return `That ${noun} is ${formatBytesOver(file.size, limit)}. The limit is ${formatBytes(limit)}.${tip}`;
}

/** The address as stored in settings: `/media/<id>.<ext>` when it's one of our uploads. */
function storedValue(url: string, output: 'path' | 'url'): string {
  if (output === 'url') return url;
  try {
    const { pathname } = new URL(url, window.location.origin);
    return pathname.startsWith('/media/') ? pathname : url;
  } catch {
    return url;
  }
}

/** The file's own part of the address, for the label (`abc….webm`). */
function shortName(value: string): string {
  const last = value.split(/[?#]/)[0]?.split('/').pop() ?? value;
  const dot = last.lastIndexOf('.');
  const stem = dot > 0 ? last.slice(0, dot) : last;
  const ext = dot > 0 ? last.slice(dot) : '';
  return stem.length > 12 ? `${stem.slice(0, 8)}…${ext}` : last;
}

/** A checkerboard behind previews, so a transparent picture or video reads as transparent. */
const CHECKERBOARD = {
  backgroundImage:
    'repeating-conic-gradient(var(--color-surface-raised) 0 25%, var(--color-surface-sunken) 0 50%)',
  backgroundSize: '16px 16px',
} as const;

const LABELS: Readonly<Record<MediaUploadKind, { upload: string; remove: string }>> = {
  image: { upload: 'Upload picture', remove: 'Remove picture' },
  visual: { upload: 'Upload picture or video', remove: 'Remove picture or video' },
  sound: { upload: 'Upload sound', remove: 'Remove sound' },
  music: { upload: 'Upload music', remove: 'Remove music' },
};

/**
 * Upload a picture, WebM video, sound or music file for this server, with a
 * preview of what's set. Uploads only, no links: the overlays' security
 * policy loads media from the dashboard itself, so a link elsewhere would
 * never show up on stream. The value is the uploaded file's address
 * (`/media/<id>.<ext>` by default, or the full URL with `output="url"`), or
 * null when nothing is set.
 */
export function MediaUploadField({
  guildId,
  kind,
  value,
  onChange,
  onUploaded,
  emptyText,
  disabled = false,
  showHint = true,
  output = 'path',
  previewClassName = 'h-16 max-w-48',
}: {
  guildId: string;
  kind: MediaUploadKind;
  value: string | null;
  onChange: (value: string | null) => void;
  /** Also told the chosen file's name and size, for example to name a track after it. */
  onUploaded?: (file: { value: string; name: string; bytes: number }) => void;
  /** Shown when nothing is set (for sounds, say what plays instead). */
  emptyText?: string;
  disabled?: boolean;
  showHint?: boolean;
  output?: 'path' | 'url';
  previewClassName?: string;
}) {
  const fileRef = useRef<HTMLInputElement>(null);
  const [uploading, setUploading] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [broken, setBroken] = useState(false);

  async function upload(file: File): Promise<void> {
    setError(null);
    const problem = mediaUploadProblem(kind, file);
    if (problem) {
      setError(problem);
      return;
    }
    setUploading(true);
    try {
      const apiKind = MEDIA_UPLOAD_API_KIND[kind];
      const body = new FormData();
      body.append('file', file);
      body.append('kind', apiKind);
      const response = await fetch(`/api/servers/${guildId}/media?kind=${apiKind}`, {
        method: 'POST',
        body,
      });
      const result = (await response.json().catch(() => null)) as {
        ok?: boolean;
        url?: string;
        error?: string;
      } | null;
      if (!response.ok || !result?.ok || !result.url) {
        setError(result?.error ?? `The upload failed (${response.status}). Try again.`);
        return;
      }
      const stored = storedValue(result.url, output);
      setBroken(false);
      onChange(stored);
      onUploaded?.({ value: stored, name: file.name, bytes: file.size });
    } catch {
      setError('Couldn’t reach the dashboard. Check your connection and try again.');
    } finally {
      setUploading(false);
      if (fileRef.current) fileRef.current.value = '';
    }
  }

  const shown = value?.trim() ?? '';
  const audio = kind === 'sound' || kind === 'music';
  const video = !audio && isWebmPath(shown);
  const labels = LABELS[kind];
  const EmptyIcon = kind === 'music' ? Music : audio ? FileAudio : ImageIcon;
  const frame = `${previewClassName} w-fit rounded-md border border-[var(--color-line)] object-contain`;

  return (
    <div className="flex flex-col gap-1.5">
      <div className="flex flex-wrap items-center gap-2">
        {shown && !broken ? (
          audio ? (
            <audio
              key={shown}
              src={shown}
              controls
              preload="none"
              onError={() => setBroken(true)}
              className="h-9 w-full max-w-72"
            />
          ) : video ? (
            <video
              key={shown}
              src={shown}
              muted
              loop
              autoPlay
              playsInline
              onError={() => setBroken(true)}
              className={frame}
              style={CHECKERBOARD}
            />
          ) : (
            <img
              key={shown}
              src={shown}
              alt=""
              onError={() => setBroken(true)}
              className={frame}
              style={CHECKERBOARD}
            />
          )
        ) : !shown ? (
          <span className="inline-flex items-center gap-1.5 text-xs text-[var(--color-fg-muted)]">
            <EmptyIcon className="h-3.5 w-3.5" aria-hidden />
            {emptyText ?? 'Nothing uploaded yet.'}
          </span>
        ) : null}
        {shown && (
          <span className="font-mono text-xs text-[var(--color-fg-muted)]" title={shown}>
            {shortName(shown)}
          </span>
        )}
        <div className="flex gap-2">
          <button
            type="button"
            onClick={() => fileRef.current?.click()}
            disabled={uploading || disabled}
            className={buttonClass('secondary', 'sm')}
          >
            {uploading ? (
              <Loader2 className="h-3.5 w-3.5 animate-spin" aria-hidden />
            ) : (
              <Upload className="h-3.5 w-3.5" aria-hidden />
            )}
            {uploading ? 'Uploading…' : shown ? 'Replace' : labels.upload}
          </button>
          {shown && (
            <button
              type="button"
              disabled={uploading || disabled}
              onClick={() => {
                setError(null);
                setBroken(false);
                onChange(null);
              }}
              className="grid w-8 shrink-0 place-items-center rounded-md border border-[var(--color-line)] text-[var(--color-fg-muted)] hover:text-[var(--color-danger)] disabled:opacity-50"
              title={labels.remove}
              aria-label={labels.remove}
            >
              <X className="h-3.5 w-3.5" aria-hidden />
            </button>
          )}
        </div>
        <input
          ref={fileRef}
          type="file"
          accept={MEDIA_UPLOAD_ACCEPT[kind]}
          className="hidden"
          onChange={(e) => {
            const file = e.target.files?.[0];
            if (file) void upload(file);
          }}
        />
      </div>
      {broken && (
        <span className="text-xs text-[var(--color-danger)]">
          {audio
            ? 'That file doesn’t play. Upload it again.'
            : 'That file doesn’t load. Upload it again.'}
        </span>
      )}
      {error && <span className="text-xs text-[var(--color-danger)]">{error}</span>}
      {showHint && !error && (
        <span className="text-xs text-[var(--color-fg-muted)]">{mediaUploadHint(kind)}</span>
      )}
    </div>
  );
}
