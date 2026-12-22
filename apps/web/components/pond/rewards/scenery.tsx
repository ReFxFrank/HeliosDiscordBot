/** The shop's fixed drawings: the hills, the purse, the awning, the till roll and the price board's rope. */

export function Hills() {
  return (
    <svg className="shop-hills" viewBox="0 0 1440 360" preserveAspectRatio="none" aria-hidden>
      <path
        d="M0 130 C140 40 280 50 400 120 C520 50 700 26 860 112 C1000 40 1200 30 1440 126 V360 H0 Z"
        fill="#dbe7c9"
      />
      <path
        d="M0 230 C170 150 330 160 480 224 C660 152 840 156 1000 222 C1150 164 1310 160 1440 214 V360 H0 Z"
        fill="#c4d9ae"
      />
    </svg>
  );
}

/** The viewer's purse; .p-lid opens when coins hop out. */
export function PursePic() {
  return (
    <svg className="purse-pic" viewBox="0 0 120 104" aria-hidden>
      <g stroke="#4a2c24" strokeWidth="5" strokeLinejoin="round" strokeLinecap="round">
        <path d="M22 36 C2 60 4 98 34 99 H86 C116 98 118 60 98 36 Z" fill="#8dbb73" />
        <path
          d="M10 74 C20 92 36 97 60 97 C84 97 100 92 110 74 C112 90 102 99 86 99 H34 C18 99 8 90 10 74 Z"
          fill="#6f9e5d"
          stroke="none"
        />
        <g className="p-lid">
          <path d="M18 40 C18 18 102 18 102 40 Z" fill="#8dbb73" />
          <circle cx="40" cy="20" r="12" fill="#8dbb73" />
          <circle cx="80" cy="20" r="12" fill="#8dbb73" />
        </g>
        <path d="M16 40 H104" strokeWidth="13" />
        <path d="M18 40 H102" stroke="#f3c969" strokeWidth="5" />
      </g>
      <g fill="#4a2c24">
        <circle cx="40" cy="20" r="5" />
        <circle cx="80" cy="20" r="5" />
      </g>
      <circle cx="60" cy="44" r="8" fill="#f3c969" stroke="#4a2c24" strokeWidth="4" />
      <g fill="#eab4a6">
        <ellipse cx="32" cy="66" rx="8" ry="5" />
        <ellipse cx="88" cy="66" rx="8" ry="5" />
      </g>
      <path
        d="M50 68 q10 8 20 0"
        fill="none"
        stroke="#4a2c24"
        strokeWidth="4.5"
        strokeLinecap="round"
      />
    </svg>
  );
}

/** Fourteen scallops of cloth; .hem's paths flutter. */
export function Awning() {
  return (
    <svg className="awning" viewBox="0 0 1240 148" preserveAspectRatio="xMidYMin slice" aria-hidden>
      <defs>
        <pattern id="shop-cloth" width="62" height="62" patternUnits="userSpaceOnUse" x="10">
          <rect width="62" height="62" fill="#fffaf0" />
          <rect width="31" height="62" fill="#e9a595" opacity=".62" />
          <rect width="62" height="31" fill="#e9a595" opacity=".62" />
        </pattern>
      </defs>
      <g stroke="#4a2c24" strokeWidth="5" strokeLinejoin="round">
        <path d="M62 4 H1178 L1236 92 H4 Z" fill="url(#shop-cloth)" />
        <g className="hem">
          {Array.from({ length: 14 }, (_, i) => (
            <path
              key={i}
              d={`M${4 + i * 88} 90 a44 46 0 0 0 88 0 Z`}
              fill={i % 2 ? '#fffaf0' : '#e9a595'}
            />
          ))}
        </g>
        <path d="M4 91 H1236" strokeWidth="7" strokeLinecap="round" />
      </g>
    </svg>
  );
}

export function TillHills() {
  return (
    <svg className="till-hill" viewBox="0 0 370 200" preserveAspectRatio="none" aria-hidden>
      <path d="M0 70 C70 10 150 20 210 60 C270 24 330 20 370 44 V200 H0 Z" fill="#c4d9ae" />
      <path d="M0 142 H370 V200 H0 Z" fill="#b7d2a0" />
    </svg>
  );
}

/** Where the receipt was torn off. */
export function Zigzag() {
  return (
    <svg className="zig" viewBox="0 0 480 18" preserveAspectRatio="none" aria-hidden>
      <path
        d="M1 0 V6 L16 16 L31 4 L46 16 L61 4 L76 16 L91 4 L106 16 L121 4 L136 16 L151 4 L166 16 L181 4 L196 16 L211 4 L226 16 L241 4 L256 16 L271 4 L286 16 L301 4 L316 16 L331 4 L346 16 L361 4 L376 16 L391 4 L406 16 L421 4 L436 16 L451 4 L466 16 L479 6 V0"
        fill="#fff"
        stroke="#4a2c24"
        strokeWidth="3"
        strokeLinejoin="round"
        vectorEffect="non-scaling-stroke"
      />
    </svg>
  );
}

export function Ropes() {
  return (
    <svg className="ropes" viewBox="0 0 400 58" preserveAspectRatio="none" aria-hidden>
      <path
        d="M200 4 L12 56 M200 4 L388 56"
        fill="none"
        stroke="#4a2c24"
        strokeWidth="5"
        vectorEffect="non-scaling-stroke"
      />
    </svg>
  );
}
