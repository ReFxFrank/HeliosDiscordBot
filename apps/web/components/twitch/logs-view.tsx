import Link from 'next/link';
import {
  Ban,
  Coins,
  Gift,
  Grid2x2,
  Mic,
  PackageOpen,
  Quote,
  ScrollText,
  Settings,
  Shield,
  Terminal,
  Undo2,
  Zap,
  type LucideIcon,
} from 'lucide-react';
import { EmptyState } from '../ui/empty-state';
import './logs.css';

export interface LogRow {
  id: string;
  createdAt: Date;
  kind: string;
  action: string;
  who: string;
  detail: string | null;
}

const ICONS: Record<string, LucideIcon> = {
  filter: Shield,
  blocked_term: Ban,
  nuke: Zap,
  rollback: Undo2,
  command: Terminal,
  quote: Quote,
  points: Coins,
  tts: Mic,
  reward: Gift,
  frog: PackageOpen,
  deck: Grid2x2,
  dashboard: Settings,
};

/** The log's filter chips and its table; on a phone each entry becomes a small card. */
export function LogsView({
  kinds,
  kind,
  hrefs,
  rows,
}: {
  kinds: Record<string, string>;
  kind: string;
  hrefs: Record<string, string>;
  rows: LogRow[];
}) {
  return (
    <div className="pg-logs">
      <nav className="kinds" aria-label="Show">
        {Object.entries(kinds).map(([key, label]) => (
          <Link
            prefetch={false}
            key={key}
            href={hrefs[key]!}
            className="n-pick"
            aria-current={kind === key ? 'page' : undefined}
          >
            {label}
          </Link>
        ))}
      </nav>
      <div className="n-card">
        <table>
          <thead>
            <tr>
              <th>When</th>
              <th>What</th>
              <th>Who</th>
              <th>Details</th>
            </tr>
          </thead>
          <tbody>
            {rows.length === 0 && (
              <tr className="none">
                <td colSpan={4}>
                  <EmptyState title="Nothing logged yet." />
                </td>
              </tr>
            )}
            {rows.map((row) => {
              const Icon = ICONS[row.kind] ?? ScrollText;
              return (
                <tr key={row.id}>
                  <td className="when">
                    {row.createdAt.toLocaleString('en-US', { timeZone: 'UTC' })} UTC
                  </td>
                  <td className="what">
                    <Icon className="i" aria-hidden />
                    <span>
                      {kinds[row.kind] ?? row.kind} <small>{row.action}</small>
                    </span>
                  </td>
                  <td className="who">{row.who}</td>
                  <td>{row.detail}</td>
                </tr>
              );
            })}
          </tbody>
        </table>
      </div>
    </div>
  );
}
