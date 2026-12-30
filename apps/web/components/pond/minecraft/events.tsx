import type { ReactNode } from 'react';
import {
  MINECRAFT_BLOOD_MOON,
  MINECRAFT_BOSSES,
  MINECRAFT_EVENT_GROUPS,
  type BossTier,
} from '../../../lib/minecraft-events';
import { BossArt } from './boss-art';
import { Ore } from './drawings';
import { BossClock, EventsNow, type EventsNowProps } from './events-now';

/** At most this many stand side by side; more of them take a second floor. */
const ON_A_FLOOR = 5;
function floors(tier: BossTier) {
  const bosses = MINECRAFT_BOSSES.filter((boss) => boss.tier === tier);
  const each = Math.ceil(bosses.length / Math.ceil(bosses.length / ON_A_FLOOR));
  return bosses.flatMap((_, i) => (i % each ? [] : [bosses.slice(i, i + each)]));
}

/** One size of boss: when it comes, what it brings, and who it can be, standing side by side. */
function Tier({
  tier,
  title,
  when,
  facts,
}: {
  tier: BossTier;
  title: string;
  when: ReactNode;
  facts: string;
}) {
  return (
    <div className="mc-tier" data-tier={tier}>
      <h3>{title}</h3>
      <p className="mc-tier-when">
        <b>{when}.</b> {facts}
      </p>
      <div className="mc-floors">
        {floors(tier).map((bosses) => (
          <ul className="mc-bosses" role="list" key={bosses[0]?.id}>
            {bosses.map((boss) => (
              <li key={boss.id}>
                <span className="mc-boss-art">
                  <BossArt id={boss.id} />
                </span>
                <div className="mc-boss-t">
                  <h4>{boss.name}</h4>
                  <p>{boss.about}</p>
                  <p className="mc-boss-tip">{boss.tip}</p>
                </div>
              </li>
            ))}
          </ul>
        ))}
      </div>
    </div>
  );
}

/** The server's events and boss fights: what's on, when the bosses come, and everything else that can happen. */
export function Events(props: EventsNowProps) {
  const { serverNow } = props;
  return (
    <section className="mc-layer mc-temple on-dark" id="events" aria-labelledby="mc-events">
      <div className="mc-edge mc-e2" aria-hidden="true" />
      <div className="d-wrap">
        <Ore n="emerald" top={150} />
        <h2 className="d-h2" id="mc-events">
          Events and boss fights
        </h2>
        <p className="d-lead">
          A boss climbs into the Frog Temple every hour, and in between it might rain frogs.
        </p>
        <EventsNow {...props} />
        <div className="mc-how">
          <p className="mc-how-cmd">
            Type <code>/event join</code> in the game chat to fight
          </p>
          <p>
            You have from a minute before the fight until a minute and a half into it. It takes you
            to the Frog Temple and back home after. You can die there, but your things wait in your
            grave. Everybody who fights along gets their own prizes.
          </p>
        </div>

        <Tier
          tier="small"
          title="Small bosses"
          when="Every hour, unless a bigger one takes its place"
          facts="Up to 5 minutes. Prizes up to Allthemodium."
        />
        <div className="mc-big-ones">
          <Tier
            tier="medium"
            title="Medium bosses"
            when={<BossClock tier="medium" serverNow={serverNow} />}
            facts="Up to 8 minutes. With luck, Vibranium."
          />
          <Tier
            tier="super"
            title="Super bosses"
            when={<BossClock tier="super" serverNow={serverNow} />}
            facts="Up to 12 minutes. With luck, a little Unobtainium."
          />
        </div>
        <p className="mc-wait">
          Which boss comes is a surprise, but a medium or super one is never the same twice in a
          row. Nobody online when one of those is due? It waits, and comes a few minutes after the
          first player joins.
        </p>

        <div className="mc-between">
          <h3>And in between</h3>
          <p>
            Around half past every hour, when at least two people are playing, one of these starts.
            Which one is a surprise. Everybody online is in. Not in the mood? Type{' '}
            <code>/event leave</code>.
          </p>
          <div className="mc-kinds">
            {MINECRAFT_EVENT_GROUPS.map((group) => (
              <div key={group.id}>
                <h4>{group.title}</h4>
                <dl>
                  {group.events.map((event) => (
                    <div key={event.id}>
                      <dt>{event.name}</dt>
                      <dd>{event.about}</dd>
                    </div>
                  ))}
                </dl>
              </div>
            ))}
          </div>
          <p className="mc-blood">
            <b>{MINECRAFT_BLOOD_MOON.name}</b> {MINECRAFT_BLOOD_MOON.about} Like the bosses, this
            one needs <code>/event join</code>.
          </p>
        </div>
      </div>
    </section>
  );
}
