'use client';

import { useState } from 'react';
import { GlassCard } from '../ui/glass-card';
import { EmptyState } from '../ui/empty-state';
import { buttonClass } from '../ui/button';

export interface AuditEntry {
  id: string;
  guildId: string;
  guildName: string | null;
  userId: string;
  action: string;
  module: string | null;
  createdAt: string;
}

const FIRST = 12;

/** The owner's log of dashboard changes on every server, newest first. */
export function AuditLog({ entries }: { entries: AuditEntry[] }) {
  const [all, setAll] = useState(false);
  return (
    <GlassCard className="overflow-hidden">
      <section aria-labelledby="audit-log">
        <div className="n-card-h">
          <div>
            <h2 id="audit-log" className="n-h2">
              Global audit log
            </h2>
            <p className="n-hint">
              Every dashboard change across all servers, newest first. Each server only sees its
              own.
            </p>
          </div>
        </div>
        {entries.length === 0 ? (
          <EmptyState compact title="No changes recorded yet" />
        ) : (
          <ul className="log">
            {(all ? entries : entries.slice(0, FIRST)).map((entry) => (
              <li key={entry.id}>
                <div>
                  <b>{entry.action}</b>
                  {entry.module && <span className="n-hint">{entry.module}</span>}
                </div>
                <div>
                  <span>{entry.guildName ?? 'Unknown'}</span>
                  <span className="n-hint font-mono">{entry.guildId}</span>
                  <span className="n-hint font-mono">by {entry.userId}</span>
                </div>
                <time className="n-hint">{entry.createdAt}</time>
              </li>
            ))}
          </ul>
        )}
        {!all && entries.length > FIRST && (
          <div className="p-4">
            <button
              type="button"
              className={buttonClass('secondary', 'sm')}
              onClick={() => setAll(true)}
            >
              Show all {entries.length}
            </button>
          </div>
        )}
      </section>
    </GlassCard>
  );
}
