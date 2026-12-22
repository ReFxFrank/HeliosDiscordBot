import type { CSSProperties } from 'react';
import {
  Cat,
  Coffee,
  Fish,
  Gamepad2,
  Ghost,
  Heart,
  Leaf,
  Music,
  PencilRuler,
  type LucideIcon,
} from 'lucide-react';
import type { TwitchHomepageConfig } from '@refx/shared';
import { Art } from '../art';
import { Tadpoles } from './tadpoles';
import { greeting } from './words';

/** The first of these a fact mentions gives it its picture; anything else gets a leaf. */
const PICTURES: [RegExp, LucideIcon][] = [
  [/dead by daylight|\bdbd\b|horror|spooky|scary/i, Ghost],
  [/coz|relax|chill|coffee|\btea\b/i, Coffee],
  [/design|draw|artist|student|craft/i, PencilRuler],
  [/food|sushi|fish|snack/i, Fish],
  [/\bcats?\b|kitten/i, Cat],
  [/music|song|sing/i, Music],
  [/game|minecraft/i, Gamepad2],
  [/love|favou?rite/i, Heart],
];
const TILTS = ['-2.5deg', '2deg', '-1.5deg', '3deg', '-3deg', '1.5deg'];
const PAPERS = ['--surface', '--bg-sage', '--gold', '--surface', '--ribbon'];

function Picture({ fact }: { fact: string }) {
  if (/\b(dogs?|pupp(y|ies)|nala)\b/i.test(fact)) return <Art n="nala" w={36} />;
  const Icon = PICTURES.find(([words]) => words.test(fact))?.[1] ?? Leaf;
  return <Icon aria-hidden className="i" size={26} />;
}

/** Who she is: the greeting on its card, and her facts as stickers stuck on beside it. */
export function About({ homepage }: { homepage: TwitchHomepageConfig }) {
  const { title, text } = greeting(homepage.about);
  return (
    <section className="d-sec d-blush" id="about" aria-labelledby="about-title">
      <span className="d-scallop" style={{ '--c': 'var(--bg-blush)' } as CSSProperties} />
      <div className="d-wrap about">
        {homepage.about && (
          <div className="about-say">
            <Tadpoles />
            <div className="d-card">
              <h2 className="d-h2" id="about-title">
                {title}
              </h2>
              <p>{text}</p>
            </div>
          </div>
        )}
        {homepage.facts.length > 0 && (
          <div>
            {homepage.about ? (
              <h3 className="d-h3 facts-title">A few things about me</h3>
            ) : (
              <h2 className="d-h2 facts-title" id="about-title">
                A few things about me
              </h2>
            )}
            <ul className="facts">
              {homepage.facts.map((fact, i) => (
                <li key={i} data-in="pop">
                  <span
                    className="fact"
                    style={
                      {
                        '--r': TILTS[i % TILTS.length],
                        background: `var(${PAPERS[i % PAPERS.length]})`,
                      } as CSSProperties
                    }
                  >
                    <Picture fact={fact} />
                    {fact}
                  </span>
                </li>
              ))}
            </ul>
          </div>
        )}
      </div>
    </section>
  );
}
