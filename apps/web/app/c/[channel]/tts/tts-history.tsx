import { formatAgo } from '../../../../lib/twitch-points';
import { TTS_HISTORY_EMPTY_TEXT, ttsHistoryStatus } from '../../../../lib/viewer-tts';

export interface TtsHistoryRow {
  id: string;
  text: string;
  voiceLabel: string;
  cost: number;
  status: 'CHECKING' | 'QUEUED' | 'REFUNDED';
  refundReason: string | null;
  refundDetail: string | null;
  createdAt: Date;
  /** The queue's message, with the voice it was really read in. */
  message: { status: string; voice?: string } | null;
}

/** The viewer's own website TTS messages, newest first, with what happened to each. */
export function TtsHistory({ rows, currency, now }: { rows: TtsHistoryRow[]; currency: string; now: number }) {
  return (
    <section className="tlb-panel trw-history" aria-labelledby="trw-tts-history-title">
      <h2 id="trw-tts-history-title" className="trw-section-title">
        My TTS messages
      </h2>
      {rows.length === 0 ? (
        <p className="trw-empty">{TTS_HISTORY_EMPTY_TEXT}</p>
      ) : (
        <ol className="trw-history-list">
          {rows.map((row) => {
            const status = ttsHistoryStatus(row);
            return (
              <li key={row.id} className="trw-history-row">
                <div className="trw-history-head">
                  <span className="trw-history-title">“{row.text}”</span>
                  <span className="trw-pill" data-tone={status.tone}>
                    {status.label}
                  </span>
                </div>
                <p className="trw-history-meta">
                  <span>{row.cost > 0 ? `${row.cost.toLocaleString('en-US')} ${currency}` : 'Free'}</span>
                  <span>{row.voiceLabel}</span>
                  <time dateTime={row.createdAt.toISOString()}>{formatAgo(row.createdAt.getTime(), now)}</time>
                  {status.note && <span>{status.note}</span>}
                </p>
              </li>
            );
          })}
        </ol>
      )}
    </section>
  );
}
