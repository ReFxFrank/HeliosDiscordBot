import {
  rewardPerks,
  rewardPrice,
  type TwitchReward,
  type TwitchRewardPricing,
  type TwitchRewardRoles,
} from '@refx/shared';
import { count } from './items';
import { Ropes } from './scenery';

const NOBODY: TwitchRewardRoles = { broadcaster: false, moderator: false, vip: false };

/** What each reward costs for whom, chalked up. Only for a channel where that differs. */
export function PriceBoard({
  rewards,
  pricing,
  roles,
}: {
  rewards: readonly TwitchReward[];
  pricing: TwitchRewardPricing;
  /** Null when nobody is signed in. */
  roles: TwitchRewardRoles | null;
}) {
  const perks = rewardPerks(pricing);
  if (!perks) return null;
  const staff = Boolean(roles && (roles.broadcaster || roles.moderator)) && pricing.modsFree;
  const vip = !staff && Boolean(roles?.vip) && pricing.vipDiscount > 0;
  const columns = [
    { key: 'all', label: 'Everyone', roles: NOBODY, you: roles !== null && !staff && !vip },
    ...(pricing.vipDiscount > 0
      ? [{ key: 'vip', label: 'VIPs', roles: { ...NOBODY, vip: true }, you: vip }]
      : []),
    ...(pricing.modsFree
      ? [{ key: 'mod', label: 'Mods', roles: { ...NOBODY, moderator: true }, you: staff }]
      : []),
  ];
  return (
    <div data-in="rise">
      <Ropes />
      <div className="board">
        <div className="chalk on-dark">
          <h2>Today’s prices</h2>
          <p>
            {perks}. {roles ? 'Your price is on the tag.' : 'Sign in and your price is on the tag.'}
          </p>
          <div className="chalk-in">
            <table>
              <thead>
                <tr>
                  <th scope="col">Reward</th>
                  {columns.map((column) => (
                    <th key={column.key} scope="col">
                      {column.label}
                      {column.you && <span className="sr"> (you)</span>}
                    </th>
                  ))}
                </tr>
              </thead>
              <tbody>
                {rewards.map((reward) => (
                  <tr key={reward.id}>
                    <th scope="row">{reward.title}</th>
                    {columns.map((column) => {
                      const price = rewardPrice(reward, pricing, column.roles);
                      return (
                        <td key={column.key} className={column.you ? 'you' : undefined}>
                          {price > 0 ? count(price) : 'Free'}
                        </td>
                      );
                    })}
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </div>
      </div>
    </div>
  );
}
