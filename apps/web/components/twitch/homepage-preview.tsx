'use client';

import { useEffect, useRef, useState } from 'react';
import { Monitor, Smartphone } from 'lucide-react';
import { HOMEPAGE_DAY_LABELS, HOMEPAGE_SOCIALS, type TwitchHomepageConfig } from '@refx/shared';
import { formatStreamLength } from '../../lib/stream-schedule';
import { Art } from '../pond/art';

export type HomepageSection =
  'welcome' | 'schedule' | 'about' | 'community' | 'rules' | 'clips' | 'links' | 'credits';

/** "20:00" as visitors read it, "8:00 PM". */
function clock(time: string): string {
  const [hour = 0, minute = 0] = time.split(':').map(Number);
  if (!time) return '';
  return `${hour % 12 || 12}:${String(minute).padStart(2, '0')} ${hour < 12 ? 'AM' : 'PM'}`;
}

const filled = (lines: string[]) => lines.map((line) => line.trim()).filter(Boolean);

/**
 * A small drawing of the homepage from what is in the editor now, saved or not.
 * Nothing in it can be pressed; the part being edited is outlined.
 */
export function HomepagePreview({
  value,
  name,
  address,
  section,
}: {
  value: TwitchHomepageConfig;
  name: string;
  address: string;
  section: HomepageSection | null;
}) {
  const [phone, setPhone] = useState(false);
  const [live, setLive] = useState(false);
  const screen = useRef<HTMLDivElement>(null);

  // Bring the part being edited into view, moving only the drawing.
  useEffect(() => {
    const box = screen.current;
    const part = box?.querySelector<HTMLElement>('[data-now="true"]');
    if (!box || !part) return;
    const top =
      part.getBoundingClientRect().top - box.getBoundingClientRect().top + box.scrollTop - 8;
    const still = window.matchMedia('(prefers-reduced-motion: reduce)').matches;
    box.scrollTo({ top, behavior: still ? 'auto' : 'smooth' });
  }, [section, phone]);

  const now = (id: HomepageSection) => ({ 'data-now': section === id });
  const length = formatStreamLength(value.durationHours);
  const facts = filled(value.facts);
  const rules = filled(value.rules);
  const perks = filled(value.discord.perks);
  const credits = filled(value.credits);
  const socials = HOMEPAGE_SOCIALS.filter((social) => value.socials[social.key].trim());

  return (
    <section className="hp-preview" aria-label="Preview of your homepage">
      <div className="hp-tools">
        <div className="n-seg" role="group" aria-label="Screen size">
          <button type="button" aria-pressed={!phone} onClick={() => setPhone(false)}>
            <Monitor className="h-4 w-4" aria-hidden /> Desktop
          </button>
          <button type="button" aria-pressed={phone} onClick={() => setPhone(true)}>
            <Smartphone className="h-4 w-4" aria-hidden /> Phone
          </button>
        </div>
        <div className="n-seg" role="group" aria-label="Stream">
          <button type="button" aria-pressed={live} onClick={() => setLive(true)}>
            Live
          </button>
          <button type="button" aria-pressed={!live} onClick={() => setLive(false)}>
            Offline
          </button>
        </div>
      </div>
      <div className="hp-window">
        <p className="hp-address">{address}</p>
        <div className="hp-screen" ref={screen} tabIndex={0} aria-label="Preview, scrolls">
          <div className="hp-site" data-phone={phone}>
            <div className="hp-hero" {...now('welcome')}>
              {value.eyebrow.trim() && <span className="hp-chip">{value.eyebrow}</span>}
              <p className="hp-name">{name}</p>
              <p>{value.tagline}</p>
              {live && <span className="hp-live">Live now</span>}
              <p className="hp-btns">
                <span className="hp-btn hp-go">{live ? 'Watch live now' : 'Follow on Twitch'}</span>
                {value.discord.invite.trim() && <span className="hp-btn">Join the Discord</span>}
              </p>
              <span className="hp-frog">
                <Art n="frog" mood={live ? 'happy' : 'sleep'} w={76} />
              </span>
            </div>
            {value.schedule.length > 0 && (
              <div className="hp-part" {...now('schedule')}>
                <p className="hp-ribbon">Stream schedule</p>
                {length && <p>Streams usually run {length}.</p>}
                <ul className="hp-days">
                  {value.schedule.map((row, index) => (
                    <li key={index}>
                      <Art n={row.off ? 'lotus' : 'pad'} w={52} />
                      <b>{HOMEPAGE_DAY_LABELS[row.day]}</b>
                      <span>{row.off ? row.note || 'Rest day' : clock(row.time)}</span>
                      {!row.off && row.note && <small>{row.note}</small>}
                    </li>
                  ))}
                </ul>
              </div>
            )}
            {(value.about.trim() || facts.length > 0) && (
              <div className="hp-part" {...now('about')}>
                <p className="hp-ribbon">About me</p>
                <p>{value.about}</p>
                <ul className="hp-tags">
                  {facts.map((fact, index) => (
                    <li key={index}>{fact}</li>
                  ))}
                </ul>
              </div>
            )}
            {value.discord.invite.trim() && (
              <div className="hp-part" {...now('community')}>
                <p className="hp-ribbon">{value.discord.name || 'The Discord'}</p>
                {value.communityName && <p>Home of the {value.communityName}.</p>}
                <p>{value.discord.blurb}</p>
                <ul className="hp-tags">
                  {perks.map((perk, index) => (
                    <li key={index}>{perk}</li>
                  ))}
                </ul>
              </div>
            )}
            {rules.length > 0 && (
              <div className="hp-part" {...now('rules')}>
                <p className="hp-ribbon">Pond rules</p>
                <ol className="hp-rules">
                  {rules.map((rule, index) => (
                    <li key={index}>{rule}</li>
                  ))}
                </ol>
                <p>{value.rulesNote}</p>
              </div>
            )}
            {value.showClips && (
              <div className="hp-part" {...now('clips')}>
                <p className="hp-ribbon">Top clips</p>
                <p>Your most viewed Twitch clips show here.</p>
              </div>
            )}
            <div className="hp-foot" {...now('links')}>
              <ul className="hp-tags">
                <li>Twitch</li>
                {value.discord.invite.trim() && <li>Discord</li>}
                {socials.map((social) => (
                  <li key={social.key}>{social.label}</li>
                ))}
              </ul>
              <div {...now('credits')}>
                {credits.map((line, index) => (
                  <p key={index}>{line}</p>
                ))}
              </div>
            </div>
          </div>
        </div>
      </div>
    </section>
  );
}
