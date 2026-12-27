import type { CSSProperties } from 'react';
import { FROG_RARITY_LABELS, type FrogRarity } from '@refx/shared';
import { FROG_RARITY_LOOK } from '../../lib/frog-box';
import { frogLabel, type FrogChangeItem } from '../../lib/twitch-frogs';
import { viewerLabel } from '../../lib/twitch-rewards';
import { Badge } from '../ui/badge';
import { EmptyState } from '../ui/empty-state';
import { FrogArt } from './frogs/frog-art';
import { FrogClockProvider } from './frogs/motion';

/** A rarity with its colour from the stream: the word says it, the dot only helps. */
export function RarityBadge({ rarity }: { rarity: FrogRarity }) {
  return (
    <span
      className="n-badge fr-rarity"
      style={{ '--rarity': FROG_RARITY_LOOK[rarity].main } as CSSProperties}
    >
      {FROG_RARITY_LABELS[rarity]}
    </span>
  );
}

const DID: Record<FrogChangeItem['kind'], string> = {
  open: 'opened',
  give: 'was given',
  remove: 'lost',
};

/** The latest boxes, gifts and removals, newest first. */
export function FrogsRecent({ items, currency }: { items: FrogChangeItem[]; currency: string }) {
  return (
    <section className="n-card" aria-label="Recent openings">
      <div className="n-card-h">
        <h2 className="n-h2">Recent openings</h2>
        <span className="n-hint">The latest first</span>
      </div>
      {items.length === 0 ? (
        <EmptyState
          title="No boxes opened yet."
          description="Every box viewers open shows up here, with the frog that was in it."
        />
      ) : (
        // Nothing moves in here: fifty blinking frogs would be a lot.
        <FrogClockProvider still>
          <ul className="n-list">
            {items.map((item) => (
              <li key={item.id} className="n-row">
                <span className={item.kind === 'remove' ? 'fr-face is-gone' : 'fr-face'}>
                  <FrogArt id={item.frog.id} shiny={item.madeShiny} />
                </span>
                <div className="fr-say">
                  <p className="n-row-t">
                    {viewerLabel(item.displayName, item.login)}{' '}
                    <span className="font-normal text-[var(--color-fg-muted)]">
                      {DID[item.kind]}
                    </span>{' '}
                    {frogLabel(item.frog)}
                  </p>
                  <p className="n-hint">
                    {item.kind === 'open' &&
                      `${item.cost > 0 ? `${item.cost.toLocaleString('en-US')} ${currency}` : 'free'} · `}
                    {item.by && `by ${item.by} · `}
                    {item.brokeShiny && 'a Shiny went back to 4 copies · '}
                    <span title={item.at}>{item.ago}</span>
                  </p>
                </div>
                <span className="fr-tags">
                  {item.isNew && <Badge tone="success">New</Badge>}
                  {item.madeShiny && <Badge tone="warning">Shiny</Badge>}
                  {item.kind === 'give' && <Badge tone="info">Gift</Badge>}
                  {item.kind === 'remove' && <Badge>Removed</Badge>}
                  <RarityBadge rarity={item.frog.rarity} />
                </span>
              </li>
            ))}
          </ul>
        </FrogClockProvider>
      )}
    </section>
  );
}
