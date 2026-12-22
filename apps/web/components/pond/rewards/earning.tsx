import type { CSSProperties, ReactNode } from 'react';
import type { TwitchChatConfig } from '@refx/shared';
import { Art } from '../art';
import { Drips } from './drips';

/** How the purse fills, from the channel's own Points settings. Nothing to earn here, nothing shown. */
export function Earning({ points }: { points: TwitchChatConfig['points'] }) {
  const { name, perInterval, intervalMinutes, activeBonus, subMultiplier } = points;
  const every = intervalMinutes === 1 ? 'every minute' : `every ${intervalMinutes} minutes`;
  const ways = [
    perInterval > 0 && {
      key: 'watch',
      title: 'Watch the stream',
      text: `${name} land ${every} while she’s live.`,
      each: 2.4,
      frog: <Art n="frog" />,
    },
    activeBonus > 0 && {
      key: 'chat',
      title: 'Say something',
      text: 'Chatting earns a little extra on top.',
      each: 2,
      frog: (
        <>
          <span className="chat-bit">hii froggo</span>
          <Art n="frog" mood="wow" />
        </>
      ),
    },
    subMultiplier > 1 &&
      perInterval + activeBonus > 0 && {
        key: 'sub',
        title: `Subs earn ${subMultiplier}x ${name}`,
        text: 'Same stream, fuller purse.',
        each: 1.6,
        frog: <Art n="frog" mood="happy" wear="crown" />,
      },
  ].filter((way): way is Exclude<typeof way, false> => way !== false);
  if (ways.length === 0) return null;
  return (
    <section className="d-sec d-sage earn" aria-labelledby="earn-t">
      <span className="d-scallop" />
      <div className="d-wrap earn-top">
        <div className="d-ribbon d-ribbon-sage" data-in="unroll">
          <h2 id="earn-t">Fill your purse</h2>
        </div>
        <p className="d-lead">{name} drop in by themselves while you hang out in the pond.</p>
      </div>
      <div className="earn-water" data-water-zone="1">
        <canvas data-water="day" aria-hidden />
        <div className="d-wrap" style={{ '--ways': ways.length } as CSSProperties}>
          <Drips>
            {ways.map((way) => (
              <Earner key={way.key} each={way.each} frog={way.frog}>
                <b>{way.title}</b>
                {way.text}
              </Earner>
            ))}
          </Drips>
        </div>
      </div>
    </section>
  );
}

function Earner({ each, frog, children }: { each: number; frog: ReactNode; children: ReactNode }) {
  return (
    <div className="earner">
      <span className="earn-sit" aria-hidden>
        <span className="drip" data-each={each}>
          <Art n="ribbit" w={34} />
        </span>
        {frog}
        <Art n="pad" />
      </span>
      <p className="earn-say">{children}</p>
    </div>
  );
}
