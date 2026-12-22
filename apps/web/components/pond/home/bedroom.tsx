import { Art } from '../art';

/** What the television shows while she isn't live: the frog asleep under a quilt. */
export function Bedroom() {
  return (
    <>
      <svg className="room" viewBox="0 0 640 360" preserveAspectRatio="xMaxYMid slice" aria-hidden>
        <rect width="640" height="360" fill="#33211b" />
        <path
          d="M80 0 V300 M160 0 V300 M240 0 V300 M320 0 V300 M400 0 V300 M480 0 V300 M560 0 V300"
          stroke="#2b1a15"
          strokeWidth="4"
        />
        <path d="M0 300 H640 V360 H0 Z" fill="#221510" />
        <g stroke="#4a2c24" strokeLinejoin="round" strokeLinecap="round">
          <rect x="506" y="22" width="112" height="104" rx="16" fill="#2f4a3c" strokeWidth="8" />
          <path
            d="M590 44 A21 21 0 1 0 598 76 A25 25 0 0 1 590 44 Z"
            fill="#f6ecd9"
            stroke="none"
          />
          <circle cx="530" cy="46" r="3.5" fill="#f3c969" stroke="none" />
          <circle cx="542" cy="92" r="2.8" fill="#f6ecd9" stroke="none" />
          <path d="M562 24 V124 M508 74 H616" strokeWidth="6" />
          <rect x="496" y="122" width="132" height="13" rx="6.5" fill="#7a4a35" strokeWidth="6" />
          <g transform="translate(-13 0)">
            <path
              d="M344 300 V178 Q344 158 364 158 H612 Q632 158 632 178 V300 Z"
              fill="#7a4a35"
              strokeWidth="8"
            />
            <path
              d="M372 300 V196 Q372 184 384 184 H592 Q604 184 604 196 V300 Z"
              fill="#8c5941"
              strokeWidth="5"
            />
            <path d="M344 330 V150 M632 330 V150" strokeWidth="22" />
            <path d="M344 330 V150 M632 330 V150" stroke="#a86f50" strokeWidth="10" />
            <circle cx="344" cy="140" r="15" fill="#e4b25e" strokeWidth="7" />
            <circle cx="632" cy="140" r="15" fill="#e4b25e" strokeWidth="7" />
            <path
              d="M392 250 C386 206 410 200 488 200 C566 200 590 206 584 250 Z"
              fill="#fffaf0"
              strokeWidth="7"
            />
            <path d="M329 178 C322 136 366 136 359 178" fill="none" strokeWidth="15" />
            <path
              d="M329 178 C322 136 366 136 359 178"
              fill="none"
              stroke="#e9a595"
              strokeWidth="6"
            />
            <rect x="319" y="172" width="18" height="32" rx="9" fill="#e9a595" strokeWidth="5" />
            <rect x="351" y="172" width="18" height="32" rx="9" fill="#e9a595" strokeWidth="5" />
          </g>
        </g>
      </svg>
      <span className="tv-bed" aria-hidden>
        <Art n="frog" mood="sleep" wear="nightcap" />
        <svg className="quilt" viewBox="320 236 320 124" preserveAspectRatio="none" aria-hidden>
          <g stroke="#4a2c24" strokeLinejoin="round" strokeLinecap="round">
            <path
              d="M326 372 V304 C326 268 362 258 402 262 C460 270 516 270 574 262 C614 258 650 268 650 304 V372 Z"
              fill="#e9a595"
              strokeWidth="7"
            />
            <path
              d="M326 304 C326 268 362 258 402 262 C460 270 516 270 574 262 C614 258 650 268 650 304 C614 290 578 292 548 296 C508 300 468 300 428 296 C398 292 362 290 326 304 Z"
              fill="#fffaf0"
              strokeWidth="6"
            />
            <path d="M376 316 L424 312 L428 354 L380 358 Z" fill="#8dbb73" strokeWidth="5" />
            <path d="M548 314 L592 320 L586 360 L544 354 Z" fill="#f3c969" strokeWidth="5" />
            <path d="M466 324 L508 322 L510 362 L468 364 Z" fill="#fbe0da" strokeWidth="5" />
            <g fill="none" strokeWidth="3">
              <path d="M368 326 h8 M369 342 h8 M424 326 h9 M426 342 h9" />
              <path d="M540 328 h9 M538 344 h9 M590 334 h8" />
              <path d="M458 336 h9 M458 350 h9 M507 336 h9" />
            </g>
          </g>
        </svg>
        <Art n="zzz" />
      </span>
    </>
  );
}
