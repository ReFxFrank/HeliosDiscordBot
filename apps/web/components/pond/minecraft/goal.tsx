import type { MinecraftGoal } from '../../../lib/minecraft-feed';
import { formatAmount } from '../../../lib/minecraft-format';
import { Ore, RewardArt } from './drawings';
import { Vault, type Donor } from './vault';

/** The community goal: how far the server has got, what it wins, who gave the most. */
export function Goal({ goal }: { goal: MinecraftGoal }) {
  const shown = Math.min(goal.progress, goal.target);
  const numbers = `${formatAmount(goal.progress)} / ${formatAmount(goal.target)} ${goal.itemName}`;
  const bars = Math.min(100, Math.max(1, Math.round(goal.target)));
  const each = goal.target / bars;
  const filled = goal.complete ? bars : Math.floor(shown / each);
  let given = 0;
  const donors: Donor[] = goal.topDonors.map((d) => {
    const from = Math.min(filled, Math.round(given / each));
    given += d.amount;
    // A gift smaller than a bar still shows as one.
    const to = Math.min(filled, Math.max(from + 1, Math.round(given / each)));
    return { name: d.name, uuid: d.uuid, amount: formatAmount(d.amount), bars: [from, to] };
  });
  const one = bars === 100 ? 'Each bar in the vault is 1% of the goal.' : null;
  const note = [
    one ?? `The vault has one bar for each ${goal.itemName}.`,
    donors.length ? 'Press a donor to see theirs.' : '',
  ]
    .join(' ')
    .trim();
  const big = formatAmount(goal.progress);

  return (
    <section className="mc-layer mc-deep on-dark" id="goal" aria-labelledby="mc-goal">
      <div className="mc-edge mc-e3" aria-hidden="true" />
      <div className="d-wrap">
        <Ore n="gold" top={30} />
        <Vault
          name={goal.name}
          itemName={goal.itemName}
          target={goal.target}
          shown={shown}
          valueText={`${numbers}, ${goal.percent}%${goal.complete ? ', complete' : ''}`}
          bars={bars}
          filled={filled}
          donors={donors}
          note={note}
        >
          <h2 className="d-h2" id="mc-goal">
            {goal.name}
          </h2>
          <p className="d-lead">A goal the whole server works on together.</p>
          <p className="mc-big" data-long={big.length > 7 ? '' : undefined}>
            <span className="num">{big}</span>
            <small>
              of {formatAmount(goal.target)} {goal.itemName}, {goal.percent}%
            </small>
          </p>
          {goal.complete && <p className="d-chip d-chip-gold">Complete!</p>}
          {goal.rewards.length > 0 && (
            <>
              <h3 id="mc-loot">{goal.complete ? 'Rewards' : 'Rewards when it’s done'}</h3>
              <ul className="mc-loot" aria-labelledby="mc-loot">
                {goal.rewards.map((r, i) => (
                  <li key={`${r.item ?? r.itemName}-${i}`}>
                    <RewardArt item={r.item ?? r.itemName} />
                    <span>
                      {formatAmount(r.count)} × {r.itemName}
                    </span>
                  </li>
                ))}
              </ul>
            </>
          )}
        </Vault>
      </div>
    </section>
  );
}
