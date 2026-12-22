import { formatAgo } from '../../../lib/twitch-points';
import {
  TTS_HISTORY_EMPTY_TEXT,
  ttsHistoryStatus,
  ttsHistoryVoice,
  type TtsHistoryStatus,
} from '../../../lib/viewer-tts';
import { Art } from '../art';
import { voiceTone } from './voices';

export interface SpeakMessage {
  id: string;
  text: string;
  /** The voice the viewer picked. */
  voice: string;
  cost: number;
  status: 'CHECKING' | 'QUEUED' | 'REFUNDED';
  refundReason: string | null;
  refundDetail: string | null;
  createdAt: Date;
  /** The queue's message, with the voice it was really read in. */
  message: { status: string; voice?: string } | null;
}

const chip = ({ tone, final }: TtsHistoryStatus) => {
  if (tone === 'warning') return 'sp-s-back';
  if (final) return 'sp-s-done';
  return tone === 'accent' ? 'sp-s-play' : 'sp-s-wait';
};

/** The viewer's own website messages, newest first, with what happened to each. */
export function SpeakMessages({
  rows,
  currency,
  now,
}: {
  rows: SpeakMessage[];
  currency: string;
  now: number;
}) {
  if (rows.length === 0) {
    return <p className="d-lead sp-none">{TTS_HISTORY_EMPTY_TEXT}</p>;
  }
  return (
    <ol className="sp-list">
      {rows.map((row) => {
        const status = ttsHistoryStatus(row);
        const tone = chip(status);
        return (
          <li key={row.id} className="sp-row" data-in="rise">
            <span
              className="sp-face"
              data-tone={voiceTone(row.message?.voice || row.voice)}
              aria-hidden
            >
              <Art n="frog" still />
            </span>
            <div className="sp-what">
              <p className="sp-q">“{row.text}”</p>
              <p className="sp-meta">
                <span>
                  {row.cost > 0 ? `${row.cost.toLocaleString('en-US')} ${currency}` : 'Free'}
                </span>
                <span>{ttsHistoryVoice(row)}</span>
                <time dateTime={row.createdAt.toISOString()}>
                  {formatAgo(row.createdAt.getTime(), now)}
                </time>
                {status.note && <span>{status.note}</span>}
              </p>
            </div>
            {/* The key makes a new status pop in when the page hears about it. */}
            <span key={status.label} className={`d-chip ${tone}`} data-in="pop">
              {tone === 'sp-s-play' && (
                <span className="wave sp-wave" data-on="true" aria-hidden>
                  <i />
                  <i />
                  <i />
                </span>
              )}
              {status.label}
            </span>
          </li>
        );
      })}
    </ol>
  );
}
