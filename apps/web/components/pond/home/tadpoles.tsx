'use client';

import { useScene } from '../pond';

/** Three tadpoles that wriggle in along the top of the About card, nose to tail. */
export function Tadpoles() {
  const ref = useScene<HTMLSpanElement>((s, { gsap }) => {
    if (!s.moving) return;
    const tadpoles = s.qa('.tad');
    tadpoles.forEach((el, i) =>
      s.loop(
        el,
        gsap
          .timeline({
            repeat: -1,
            yoyo: true,
            defaults: { duration: 0.34 + i * 0.06, ease: 'sine.inOut' },
          })
          .fromTo(
            el.querySelector('.tad-tail'),
            { rotation: -13, transformOrigin: '100% 60%' },
            { rotation: 13 },
            0,
          )
          .fromTo(
            el.firstElementChild,
            { rotation: 1.6, transformOrigin: '70% 100%' },
            { rotation: -1.6 },
            0,
          ),
      ),
    );
    if (s.root.getBoundingClientRect().top < window.innerHeight) return;
    gsap.set(tadpoles, { x: -230, opacity: 0 });
    let came = false;
    s.visible(s.root, (on) => {
      if (!on || came) return;
      came = true;
      gsap.to(tadpoles, { x: 0, duration: 1.5, ease: 'power2.out', stagger: -0.16, delay: 0.4 });
      gsap.to(tadpoles, { opacity: 1, duration: 0.3, stagger: -0.16, delay: 0.4 });
    });
  }, []);
  return (
    <span className="tads" ref={ref} aria-hidden>
      {[0, 1, 2].map((i) => (
        <span key={i} className="tad">
          <svg viewBox="0 0 112 58" focusable="false">
            <path
              className="tad-tail"
              d="M56 21 C42 13 28 34 5 17 C11 40 32 48 58 45 Z"
              fill="#8dbb73"
              stroke="#4a2c24"
              strokeWidth="5"
              strokeLinejoin="round"
            />
            <ellipse
              cx="78"
              cy="33"
              rx="29"
              ry="21.5"
              fill="#8dbb73"
              stroke="#4a2c24"
              strokeWidth="5"
            />
            <path d="M56 41 C64 52 92 52 100 41 C92 46 64 46 56 41 Z" fill="#6f9e5d" opacity=".7" />
            <ellipse
              cx="68"
              cy="20"
              rx="7"
              ry="3.6"
              fill="#f6ecd9"
              opacity=".55"
              transform="rotate(-18 68 20)"
            />
            <circle cx="79" cy="30" r="4.6" fill="#4a2c24" />
            <circle cx="96" cy="30" r="4.6" fill="#4a2c24" />
            <circle cx="80.6" cy="28.3" r="1.7" fill="#fffaf0" />
            <circle cx="97.6" cy="28.3" r="1.7" fill="#fffaf0" />
            <path
              d="M84.5 36 q3.5 3.5 7 0"
              fill="none"
              stroke="#4a2c24"
              strokeWidth="2.8"
              strokeLinecap="round"
            />
            <ellipse cx="72" cy="38" rx="4.5" ry="2.8" fill="#e9a595" />
            <ellipse cx="102" cy="37.5" rx="3" ry="2.6" fill="#e9a595" />
          </svg>
        </span>
      ))}
    </span>
  );
}
