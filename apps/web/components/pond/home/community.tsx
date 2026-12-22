import type { CSSProperties } from 'react';
import type { TwitchHomepageConfig } from '@refx/shared';
import { Art } from '../art';
import { BrandIcon } from '../brand-icon';
import { External } from '../external';

/** Where chat lives between streams: the Discord server, and the pond's rules. */
export function Community({ homepage }: { homepage: TwitchHomepageConfig }) {
  const { discord, rules, rulesNote, communityName } = homepage;
  return (
    <section className="d-sec" id="community" aria-labelledby="community-title">
      <span className="d-scallop" style={{ '--c': 'var(--bg)' } as CSSProperties} />
      <div className="d-wrap">
        <div className="mid">
          <div className="d-ribbon d-ribbon-sage" data-in="unroll">
            <h2 id="community-title">Come live in the pond</h2>
          </div>
          {communityName && (
            <p className="d-lead">
              Chat is home to the {communityName}. Here’s where we hang out between streams, and how
              we keep it cozy.
            </p>
          )}
        </div>
        <div className="commune">
          {discord.invite && (
            <div className="d-card retreat" data-in="left">
              <div className="retreat-top">
                <span className="retreat-mark" aria-hidden>
                  <BrandIcon n="discord" size={34} />
                </span>
                <div>
                  <p className="d-note">Discord server</p>
                  <h3>{discord.name || 'Our Discord'}</h3>
                </div>
              </div>
              {discord.blurb && <p>{discord.blurb}</p>}
              {discord.perks.length > 0 && (
                <ul className="perks">
                  {discord.perks.map((perk, i) => (
                    <li key={i}>
                      <Art n="star" w={24} />
                      <span>{perk}</span>
                    </li>
                  ))}
                </ul>
              )}
              <div className="lounge" aria-hidden>
                <canvas data-water="day" />
                {discord.name && <span className="lounge-sign">{discord.name}</span>}
                <span className="pal pal-1">
                  <Art n="frog" wear="glasses" />
                  <Art n="pad" />
                </span>
                <span className="pal pal-2">
                  <Art n="frog" mood="happy" wear="headphones" />
                  <Art n="pad" tone="dark" />
                </span>
                <span className="pal pal-3">
                  <Art n="frog" mood="happy" />
                  <Art n="pad" />
                </span>
              </div>
              <External href={discord.invite} className="d-btn d-btn-discord d-btn-wide">
                <BrandIcon n="discord" size={22} />
                Join {discord.name || 'the Discord'}
              </External>
            </div>
          )}
          {rules.length > 0 && (
            <div className="d-card pond-rules" data-in="right">
              <h3>Pond rules</h3>
              <ol className="rules">
                {rules.map((rule, i) => (
                  <li key={i}>{rule}</li>
                ))}
              </ol>
              {rulesNote && <p className="rules-note">{rulesNote}</p>}
            </div>
          )}
        </div>
      </div>
    </section>
  );
}
