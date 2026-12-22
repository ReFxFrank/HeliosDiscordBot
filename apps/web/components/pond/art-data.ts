/**
 * The pond's artwork, in the palette and shapes the site has always used: sage
 * frogs, cream bellies, blush cheeks, a thick cocoa outline. Every piece is
 * plain SVG with named parts (class="f-...") so motion.ts can move them. All of
 * it is fixed text written here: nothing from a user or the database goes in.
 * Drawn on the page by <Art n="frog" /> (art.tsx).
 */

export interface Drawing {
  viewBox: string;
  body: string;
  /** The face it starts with (frogs only). */
  mood?: string;
  /** preserveAspectRatio, for scenes that fill their box. */
  fit?: string;
}

/** What a drawing can be asked for: a frog's mood and clothes, a colour, a plain version. */
export interface Look {
  mood?: string;
  wear?: string;
  faces?: string;
  tone?: string;
  plain?: string;
}

export const C = {
  cocoa: '#4a2c24',
  sage: '#8dbb73',
  sageDark: '#6f9e5d',
  sageDeep: '#5a8a4b',
  cream: '#f6ecd9',
  paper: '#fffaf0',
  blush: '#eab4a6',
  ribbon: '#e9a595',
  berry: '#9b4a3c',
  gold: '#f3c969',
  goldDark: '#d9a63f',
  tongue: '#e8808a',
  mouth: '#7b2f33',
  pink: '#f4b9c4',
};
const O = C.cocoa;

const toes = (x: number, y: number, dir: number) =>
  [-13, 0, 13]
    .map(
      (o, i) => `<ellipse cx="${x + o * 1.05}" cy="${y + (i === 1 ? 3 : 0)}" rx="10.5" ry="8.5"/>`,
    )
    .join('') + `<ellipse cx="${x - dir * 2}" cy="${y - 5}" rx="21" ry="11"/>`;

/** Glasses for Professor Hopps (the bot), a nightcap for naps, a crown for first place, headphones for streams. */
const EXTRAS: Record<string, string> = {
  glasses: `<g class="f-glasses" fill="none" stroke="${O}" stroke-width="6"><circle cx="76" cy="66" r="26"/><circle cx="164" cy="66" r="26"/><g stroke="${C.paper}" stroke-width="4" stroke-linecap="round" opacity=".85"><path d="M58 60 Q61 50 70 47"/><path d="M146 60 Q149 50 158 47"/></g><path d="M101 63 Q120 53 139 63" stroke-linecap="round"/></g>`,
  crown: `<path class="f-brow" d="M97 38 H143 L136 74 H104 Z" fill="${C.sage}"/><g class="f-crown"><path d="M88 34 L83 2 L103 16 L120 -8 L137 16 L157 2 L152 34 Q120 44 88 34 Z" fill="${C.gold}" stroke="${O}" stroke-width="6" stroke-linejoin="round"/><circle cx="120" cy="21" r="5.5" fill="${C.ribbon}" stroke="${O}" stroke-width="3"/></g>`,
  nightcap: `<g class="f-cap"><path d="M97 38 H143 L136 74 H104 Z" fill="${C.sage}"/><path d="M70 36 C78 -8 132 -26 190 6 C172 6 164 14 162 34 Q116 14 70 36 Z" fill="${C.ribbon}" stroke="${O}" stroke-width="6" stroke-linejoin="round"/><path d="M64 42 Q116 14 168 40" fill="none" stroke="${O}" stroke-width="19" stroke-linecap="round"/><path d="M64 42 Q116 14 168 40" fill="none" stroke="${C.cream}" stroke-width="9" stroke-linecap="round"/><circle cx="193" cy="9" r="11" fill="${C.cream}" stroke="${O}" stroke-width="5"/></g>`,
  headphones: `<g class="f-phones"><path d="M38 78 C28 -10 212 -10 202 78" fill="none" stroke="${O}" stroke-width="15" stroke-linecap="round"/><path d="M38 78 C28 -10 212 -10 202 78" fill="none" stroke="${C.ribbon}" stroke-width="6" stroke-linecap="round"/><rect x="22" y="64" width="25" height="44" rx="12" fill="${C.ribbon}" stroke="${O}" stroke-width="6"/><rect x="193" y="64" width="25" height="44" rx="12" fill="${C.ribbon}" stroke="${O}" stroke-width="6"/></g>`,
};

/** Her model's own expressions, only drawn when a frog asks for them (faces="all"): cry | angry | love. */
const drop = (x: number, y: number, s = 1) =>
  `<path class="f-tear" d="M${x} ${y - 13 * s} C${x + 8 * s} ${y - 3 * s} ${x + 10 * s} ${y + 3 * s} ${x + 7 * s} ${y + 8 * s} A9 9 0 0 1 ${x - 7 * s} ${y + 8 * s} C${x - 10 * s} ${y + 3 * s} ${x - 8 * s} ${y - 3 * s} ${x} ${y - 13 * s} Z"/>`;
const heart = (x: number, y: number) =>
  `<path d="M${x} ${y + 16} C${x - 27} ${y - 2} ${x - 15} ${y - 20} ${x} ${y - 8} C${x + 15} ${y - 20} ${x + 27} ${y - 2} ${x} ${y + 16} Z"/>`;
const puff = (x: number, d: number) =>
  `<path class="f-puff" d="M${x} 30 c${-6 * d} -12 ${8 * d} -20 ${16 * d} -13 c${4 * d} -11 ${22 * d} -7 ${20 * d} 5 c${11 * d} 3 ${8 * d} 17 ${-4 * d} 16 h${-24 * d} c${-6 * d} 0 ${-9 * d} -3 ${-8 * d} -8 Z"/>`;
const FACES = (y: number) =>
  `<g class="f-cry"><g fill="none" stroke="${O}" stroke-width="7" stroke-linecap="round"><path d="M58 64 q18 13 36 0"/><path d="M146 64 q18 13 36 0"/><path d="M60 44 q12 -9 27 -3"/><path d="M180 44 q-12 -9 -27 -3"/><path d="M104 ${y + 7} q8 -10 16 -3 q8 -7 16 3" stroke-width="6"/></g><g fill="#a9d8e8" stroke="${O}" stroke-width="4" stroke-linejoin="round">${drop(70, 92)}${drop(172, 92)}</g></g><g class="f-angry"><g fill="none" stroke="${O}" stroke-linecap="round"><path d="M52 40 L95 53" stroke-width="9"/><path d="M188 40 L145 53" stroke-width="9"/><path d="M103 ${y + 7} q17 -13 34 0" stroke-width="6.5"/></g><g fill="${C.paper}" stroke="${O}" stroke-width="5" stroke-linejoin="round">${puff(214, 0.8)}${puff(26, -0.8)}</g></g><g class="f-love" fill="#d9534f" stroke="${O}" stroke-width="5" stroke-linejoin="round">${heart(76, 65)}${heart(164, 65)}</g>`;

/** The frog. moods: awake | sleep | happy | wow (and cry | angry | love with faces="all"). wear: glasses | crown | nightcap | headphones */
export function frog({ mood = 'awake', wear = '', faces = '' }: Look = {}): Drawing {
  const extras = wear.split(/[ ,]+/).filter(Boolean);
  return {
    viewBox: '-4 -34 248 254',
    mood,
    body: `
<g class="f-all">
<g class="f-feet">
<g class="f-foot-l"><g fill="${O}" stroke="${O}" stroke-width="10" stroke-linejoin="round">${toes(52, 200, 1)}</g><g fill="${C.sageDark}">${toes(52, 200, 1)}</g></g>
<g class="f-foot-r"><g fill="${O}" stroke="${O}" stroke-width="10" stroke-linejoin="round">${toes(188, 200, -1)}</g><g fill="${C.sageDark}">${toes(188, 200, -1)}</g></g>
</g>
<g class="f-body">
<g fill="${O}" stroke="${O}" stroke-width="13" stroke-linejoin="round"><circle cx="76" cy="62" r="35"/><circle cx="164" cy="62" r="35"/><path d="M20 134 C20 92 62 66 120 66 C178 66 220 92 220 134 C220 174 184 198 120 198 C56 198 20 174 20 134 Z"/></g>
<g fill="${C.sage}"><circle cx="76" cy="62" r="35"/><circle cx="164" cy="62" r="35"/><path d="M20 134 C20 92 62 66 120 66 C178 66 220 92 220 134 C220 174 184 198 120 198 C56 198 20 174 20 134 Z"/></g>
<path d="M24 150 C36 180 72 198 120 198 C168 198 204 180 216 150 C200 172 164 184 120 184 C76 184 40 172 24 150 Z" fill="${C.sageDark}" opacity=".6"/>
<ellipse class="f-belly" cx="120" cy="158" rx="61" ry="35" fill="${C.cream}"/>
<g fill="${C.cream}" opacity=".5"><ellipse cx="62" cy="43" rx="11" ry="6.5" transform="rotate(-24 62 43)"/><ellipse cx="150" cy="43" rx="11" ry="6.5" transform="rotate(-24 150 43)"/><ellipse cx="44" cy="106" rx="6" ry="10" transform="rotate(28 44 106)"/></g>
<g fill="${C.sageDark}" opacity=".75"><ellipse cx="112" cy="80" rx="5.5" ry="4"/><ellipse cx="131" cy="83" rx="4" ry="3"/><ellipse cx="122" cy="73" rx="3" ry="2.2"/></g>
<g class="f-open"><g class="f-eye f-eye-l"><circle cx="76" cy="65" r="14.5" fill="${O}"/><circle cx="81.5" cy="59" r="5" fill="${C.paper}"/><circle cx="71" cy="70.5" r="2.4" fill="${C.paper}"/></g><g class="f-eye f-eye-r"><circle cx="164" cy="65" r="14.5" fill="${O}"/><circle cx="169.5" cy="59" r="5" fill="${C.paper}"/><circle cx="159" cy="70.5" r="2.4" fill="${C.paper}"/></g></g>
<g class="f-shut" fill="none" stroke="${O}" stroke-width="7" stroke-linecap="round"><path d="M57 63 q19 16 38 0"/><path d="M145 63 q19 16 38 0"/></g>
<g class="f-glad" fill="none" stroke="${O}" stroke-width="7" stroke-linecap="round"><path d="M59 70 q17 -20 34 0"/><path d="M147 70 q17 -20 34 0"/></g>
<g class="f-cheeks" fill="${C.blush}"><ellipse cx="51" cy="113" rx="16" ry="10"/><ellipse cx="189" cy="113" rx="16" ry="10"/></g>
<path class="f-smile" d="M102 109 q18 15 36 0" fill="none" stroke="${O}" stroke-width="6.5" stroke-linecap="round"/>
<g class="f-mouth"><path d="M96 105 Q120 97 144 105 Q143 135 120 136 Q97 135 96 105 Z" fill="${C.mouth}" stroke="${O}" stroke-width="6" stroke-linejoin="round"/><path d="M104 126 Q120 113 136 126 Q130 133 120 133 Q110 133 104 126 Z" fill="${C.tongue}"/></g>
${faces ? FACES(109) : ''}
${extras.map((k) => EXTRAS[k] || '').join('')}
</g>
<g class="f-arms">
<g class="f-arm-l"><path d="M70 164 C60 178 62 190 71 200" fill="none" stroke="${O}" stroke-width="31" stroke-linecap="round"/><path d="M70 164 C60 178 62 190 71 200" fill="none" stroke="${C.sage}" stroke-width="19" stroke-linecap="round"/><g fill="none" stroke="${C.sageDark}" stroke-width="4" stroke-linecap="round"><path d="M66 200 v5"/><path d="M75 201 v4"/></g></g>
<g class="f-arm-r"><path d="M170 164 C180 178 178 190 169 200" fill="none" stroke="${O}" stroke-width="31" stroke-linecap="round"/><path d="M170 164 C180 178 178 190 169 200" fill="none" stroke="${C.sage}" stroke-width="19" stroke-linecap="round"/><g fill="none" stroke="${C.sageDark}" stroke-width="4" stroke-linecap="round"><path d="M174 200 v5"/><path d="M165 201 v4"/></g></g>
</g>
</g>`,
  };
}

/** Just the top of the head and two hands, to peek over an edge. The edge is the bottom of the box. */
export function peek({ mood = 'awake', wear = '', faces = '' }: Look = {}): Drawing {
  const extras = wear.split(/[ ,]+/).filter(Boolean);
  return {
    viewBox: '-4 -34 248 158',
    mood,
    body: `
<g class="f-all"><g class="f-body">
<g fill="${O}" stroke="${O}" stroke-width="13" stroke-linejoin="round"><circle cx="76" cy="62" r="35"/><circle cx="164" cy="62" r="35"/><path d="M20 140 C20 92 62 66 120 66 C178 66 220 92 220 140 Z"/></g>
<g fill="${C.sage}"><circle cx="76" cy="62" r="35"/><circle cx="164" cy="62" r="35"/><path d="M20 140 C20 92 62 66 120 66 C178 66 220 92 220 140 Z"/></g>
<g fill="${C.cream}" opacity=".5"><ellipse cx="62" cy="43" rx="11" ry="6.5" transform="rotate(-24 62 43)"/><ellipse cx="150" cy="43" rx="11" ry="6.5" transform="rotate(-24 150 43)"/></g>
<g fill="${C.sageDark}" opacity=".75"><ellipse cx="112" cy="82" rx="5.5" ry="4"/><ellipse cx="131" cy="85" rx="4" ry="3"/></g>
<g class="f-open"><g class="f-eye f-eye-l"><circle cx="76" cy="65" r="14.5" fill="${O}"/><circle cx="81.5" cy="59" r="5" fill="${C.paper}"/><circle cx="71" cy="70.5" r="2.4" fill="${C.paper}"/></g><g class="f-eye f-eye-r"><circle cx="164" cy="65" r="14.5" fill="${O}"/><circle cx="169.5" cy="59" r="5" fill="${C.paper}"/><circle cx="159" cy="70.5" r="2.4" fill="${C.paper}"/></g></g>
<g class="f-shut" fill="none" stroke="${O}" stroke-width="7" stroke-linecap="round"><path d="M57 63 q19 16 38 0"/><path d="M145 63 q19 16 38 0"/></g>
<g class="f-glad" fill="none" stroke="${O}" stroke-width="7" stroke-linecap="round"><path d="M59 70 q17 -20 34 0"/><path d="M147 70 q17 -20 34 0"/></g>
<g class="f-cheeks" fill="${C.blush}"><ellipse cx="51" cy="112" rx="15" ry="9"/><ellipse cx="189" cy="112" rx="15" ry="9"/></g>
<path class="f-smile" d="M104 107 q16 12 32 0" fill="none" stroke="${O}" stroke-width="6" stroke-linecap="round"/>
<g class="f-mouth"><ellipse cx="120" cy="110" rx="17" ry="12" fill="${C.mouth}" stroke="${O}" stroke-width="6"/></g>
${faces ? FACES(106) : ''}
${extras.map((k) => EXTRAS[k] || '').join('')}
</g>
<g class="f-hands">${[28, 212].map((x) => `<g fill="${C.sage}" stroke="${O}" stroke-width="6"><circle cx="${x - 13}" cy="116" r="10"/><circle cx="${x + 13}" cy="116" r="10"/><circle cx="${x}" cy="113" r="11"/></g>`).join('')}</g>
</g>`,
  };
}

/** A lily pad lying on the water, seen from the bank. */
export function pad({ tone = 'sage', plain = '' }: Look = {}): Drawing {
  const [a, b, v] =
    tone === 'dark' ? [C.sageDark, '#527f45', C.sageDeep] : [C.sage, C.sageDark, C.sageDark];
  const top = 'M112 42 L160 13 A104 34 0 1 0 201 25 Z';
  return {
    viewBox: '0 0 224 98',
    body: `
<path d="M9.6 43.4 V54.4 A104 34 0 0 0 217.6 54.4 V43.4 Z" fill="${b}" stroke="${O}" stroke-width="7" stroke-linejoin="round"/>
<path d="${top}" fill="${a}" stroke="${O}" stroke-width="7" stroke-linejoin="round"/>
${plain ? '' : `<g fill="none" stroke="${v}" stroke-width="4" stroke-linecap="round"><path d="M100 41 L30 34"/><path d="M103 47 L50 60"/><path d="M112 50 L110 66"/><path d="M122 47 L170 60"/><path d="M126 41 L188 42"/><path d="M106 36 L86 19"/></g>`}
<path d="M34 34.5 C48 24.5 70 19.5 92 18.5" fill="none" stroke="${C.cream}" stroke-width="5" stroke-linecap="round" opacity=".5"/>`,
  };
}

/** A lily pad seen from above: the mark, badges, gauges and seats. */
export const padTop = ({ tone = 'sage' }: Look = {}): Drawing => ({
  viewBox: '0 0 100 100',
  body: `<path d="M50 50 L58.6 9.5 A41.4 41.4 0 1 0 75.5 17.4 Z" fill="${tone === 'gold' ? C.gold : tone === 'blush' ? C.ribbon : C.sage}" stroke="${O}" stroke-width="6" stroke-linejoin="round"/><g fill="none" stroke="${tone === 'gold' ? C.goldDark : tone === 'blush' ? '#cf8674' : C.sageDark}" stroke-width="4" stroke-linecap="round"><path d="M57 49 L78 45"/><path d="M55 56 L69 73"/><path d="M48 58 L40 78"/><path d="M43 52 L22 56"/><path d="M45 44 L31 28"/></g>`,
});

export const leaf = (): Drawing => ({
  viewBox: '0 0 80 110',
  body: `<path d="M40 104 C8 82 4 40 40 6 C76 40 72 82 40 104 Z" fill="${C.sage}"/><path d="M40 6 C76 40 72 82 40 104 C46 72 46 40 40 6 Z" fill="${C.sageDark}" opacity=".45"/><path d="M40 104 C8 82 4 40 40 6 C76 40 72 82 40 104 Z" fill="none" stroke="${O}" stroke-width="7" stroke-linejoin="round"/><path d="M40 96 C38 70 39 44 40 18" fill="none" stroke="${C.cream}" stroke-opacity=".7" stroke-width="3" stroke-linecap="round"/>`,
});

const PETALS = [0, 72, 144, 216, 288];
export const blossom = ({ tone = 'cream' }: Look = {}): Drawing => {
  const p = tone === 'pink' ? C.pink : C.cream;
  return {
    viewBox: '0 0 100 100',
    body: `<g stroke="${O}" stroke-width="7" stroke-linejoin="round" fill="${p}">${PETALS.map((d) => `<ellipse cx="50" cy="27" rx="15" ry="19" transform="rotate(${d} 50 50)"/>`).join('')}</g><g fill="${p}">${PETALS.map((d) => `<ellipse cx="50" cy="27" rx="15" ry="19" transform="rotate(${d} 50 50)"/>`).join('')}</g><circle cx="50" cy="50" r="11" fill="${tone === 'pink' ? C.gold : C.blush}" stroke="${O}" stroke-width="4"/>`,
  };
};

/** A water lily in flower, side on. */
export const lotus = (): Drawing => ({
  viewBox: '0 0 140 96',
  body: `<g stroke="${O}" stroke-width="6" stroke-linejoin="round"><path d="M70 86 C34 86 10 66 6 40 C32 40 58 56 70 86 Z" fill="${C.ribbon}"/><path d="M70 86 C106 86 130 66 134 40 C108 40 82 56 70 86 Z" fill="${C.ribbon}"/><path d="M70 88 C40 76 28 44 36 16 C60 28 74 56 70 88 Z" fill="${C.blush}"/><path d="M70 88 C100 76 112 44 104 16 C80 28 66 56 70 88 Z" fill="${C.blush}"/><path d="M70 90 C50 66 50 30 70 6 C90 30 90 66 70 90 Z" fill="${C.cream}"/></g><path d="M70 78 C64 58 64 40 70 24" fill="none" stroke="${C.blush}" stroke-width="4" stroke-linecap="round"/>`,
});

/** Cattails: one bank of reeds. */
export const reeds = (): Drawing => ({
  viewBox: '0 0 150 260',
  body: `<g class="r-a"><path d="M52 258 C50 190 46 130 40 62" fill="none" stroke="${O}" stroke-width="12" stroke-linecap="round"/><path d="M52 258 C50 190 46 130 40 62" fill="none" stroke="${C.sageDark}" stroke-width="5" stroke-linecap="round"/><path d="M39 40 L36 8" stroke="${O}" stroke-width="5" stroke-linecap="round"/><rect x="27" y="30" width="24" height="68" rx="12" transform="rotate(-5 39 64)" fill="${C.berry}" stroke="${O}" stroke-width="6"/><path d="M35 44 L37 78" stroke="${C.ribbon}" stroke-width="4" stroke-linecap="round" opacity=".7"/></g><g class="r-b"><path d="M84 258 C88 206 94 160 104 112" fill="none" stroke="${O}" stroke-width="12" stroke-linecap="round"/><path d="M84 258 C88 206 94 160 104 112" fill="none" stroke="${C.sageDark}" stroke-width="5" stroke-linecap="round"/><path d="M109 92 L114 66" stroke="${O}" stroke-width="5" stroke-linecap="round"/><rect x="95" y="84" width="23" height="58" rx="11.5" transform="rotate(12 106 113)" fill="${C.berry}" stroke="${O}" stroke-width="6"/></g><g class="r-c"><path d="M66 258 C58 200 30 160 8 140 C10 190 34 232 58 258 Z" fill="${C.sage}" stroke="${O}" stroke-width="6" stroke-linejoin="round"/><path d="M72 258 C80 196 110 168 142 156 C140 204 112 238 84 258 Z" fill="${C.sage}" stroke="${O}" stroke-width="6" stroke-linejoin="round"/><path d="M60 258 C56 214 62 166 76 120 C92 170 92 218 84 258 Z" fill="${C.sageDark}" stroke="${O}" stroke-width="6" stroke-linejoin="round"/></g>`,
});

export const dragonfly = (): Drawing => ({
  viewBox: '0 0 120 80',
  body: `<g class="w-back" fill="${C.paper}" stroke="${O}" stroke-width="4" opacity=".95"><ellipse cx="50" cy="22" rx="10" ry="24" transform="rotate(-34 50 22)"/><ellipse cx="72" cy="20" rx="10" ry="24" transform="rotate(18 72 20)"/></g><path d="M14 58 L74 46" stroke="${O}" stroke-width="13" stroke-linecap="round"/><path d="M14 58 L74 46" stroke="${C.ribbon}" stroke-width="6" stroke-linecap="round"/><circle cx="86" cy="43" r="13" fill="${C.ribbon}" stroke="${O}" stroke-width="5"/><circle cx="91" cy="40" r="4" fill="${O}"/>`,
});

const STAR =
  'M12 2.1 L14.94 8.55 L21.99 9.36 L16.76 14.15 L18.17 21.09 L12 17.6 L5.83 21.09 L7.24 14.15 L2.01 9.36 L9.06 8.55 Z';
export const star = ({ tone = 'cream' }: Look = {}): Drawing => ({
  viewBox: '0 0 24 24',
  body: `<path d="${STAR}" fill="${tone === 'gold' ? C.gold : C.cream}" stroke="${O}" stroke-width="2.2" stroke-linejoin="round"/>`,
});
export const sparkle = ({ tone = 'gold' }: Look = {}): Drawing => ({
  viewBox: '0 0 24 24',
  body: `<path d="M12 1 C13 8 16 11 23 12 C16 13 13 16 12 23 C11 16 8 13 1 12 C8 11 11 8 12 1 Z" fill="${tone === 'cream' ? C.paper : C.gold}" stroke="${O}" stroke-width="1.8" stroke-linejoin="round"/>`,
});
export const mushroom = (): Drawing => ({
  viewBox: '0 0 48 52',
  body: `<path d="M17 28 L15 48 Q24 52 33 48 L31 28 Z" fill="${C.cream}" stroke="${O}" stroke-width="3" stroke-linejoin="round"/><path d="M4 30 C4 12 44 12 44 30 C36 34 12 34 4 30 Z" fill="#e58f86" stroke="${O}" stroke-width="3" stroke-linejoin="round"/><g fill="${C.cream}"><circle cx="16" cy="22" r="3.5"/><circle cx="29" cy="21.5" r="3.6"/><circle cx="36" cy="27" r="2.5"/><circle cx="10" cy="28" r="2"/></g>`,
});
export const vine = (): Drawing => ({
  viewBox: '0 0 220 60',
  body: `<path class="v-stem" d="M4 40 C40 8 70 56 108 28 S170 6 216 30" fill="none" stroke="${C.sageDark}" stroke-width="5" stroke-linecap="round"/>${[
    [34, 22, -30],
    [74, 40, 30],
    [120, 22, -20],
    [160, 14, 25],
    [196, 26, -35],
  ]
    .map(
      ([x, y, r]) =>
        `<g class="v-leaf" transform="translate(${x} ${y}) rotate(${r})"><path d="M0 0 C6 -12 22 -12 26 0 C22 12 6 12 0 0 Z" fill="${C.sage}" stroke="${O}" stroke-width="3"/><path d="M3 0 L22 0" stroke="${C.sageDark}" stroke-width="2" stroke-linecap="round"/></g>`,
    )
    .join('')}`,
});
export const cloud = (): Drawing => ({
  viewBox: '0 0 220 110',
  body: `<path d="M46 98 C16 98 6 74 22 58 C18 34 48 22 66 36 C76 6 126 2 142 32 C166 20 192 36 186 60 C212 68 208 98 178 98 Z" fill="${C.paper}" stroke="${O}" stroke-width="6" stroke-linejoin="round"/><path d="M58 82 C82 88 128 88 160 80" fill="none" stroke="${C.blush}" stroke-width="5" stroke-linecap="round" opacity=".7"/>`,
});
/** One Ribbit: the channel's currency. */
export const ribbit = (): Drawing => ({
  viewBox: '0 0 48 48',
  body: `<circle cx="24" cy="24" r="20" fill="${C.goldDark}" stroke="${O}" stroke-width="4"/><circle cx="24" cy="24" r="15" fill="${C.gold}"/><g fill="${O}"><circle cx="17.5" cy="20.5" r="3.6"/><circle cx="30.5" cy="20.5" r="3.6"/></g><g fill="${C.paper}"><circle cx="18.8" cy="19.2" r="1.2"/><circle cx="31.8" cy="19.2" r="1.2"/></g><path d="M16.5 28 q7.5 6 15 0" fill="none" stroke="${O}" stroke-width="3" stroke-linecap="round"/>`,
});
export const fly = (): Drawing => ({
  viewBox: '0 0 40 30',
  body: `<g class="w-back" fill="${C.paper}" stroke="${O}" stroke-width="2.5"><ellipse cx="14" cy="9" rx="9" ry="6" transform="rotate(24 14 9)"/><ellipse cx="26" cy="9" rx="9" ry="6" transform="rotate(-24 26 9)"/></g><ellipse cx="20" cy="18" rx="9" ry="7.5" fill="${O}"/><circle cx="16.5" cy="16" r="1.6" fill="${C.paper}"/><circle cx="23.5" cy="16" r="1.6" fill="${C.paper}"/>`,
});
export const zzz = (): Drawing => ({
  viewBox: '0 0 80 90',
  body: `<g fill="none" stroke="${O}" stroke-linecap="round" stroke-linejoin="round"><path class="z-a" d="M8 66 h16 l-16 18 h16" stroke-width="6"/><path class="z-b" d="M32 38 h18 l-18 20 h18" stroke-width="6.5"/><path class="z-c" d="M54 6 h20 l-20 23 h20" stroke-width="7"/></g>`,
});
/** Nala, the fluffy dog. */
export const nala = (): Drawing => ({
  viewBox: '0 0 120 110',
  body: `<g fill="${C.cream}" stroke="${O}" stroke-width="6" stroke-linejoin="round"><path d="M26 98 C16 70 24 44 60 40 C96 44 104 70 94 98 Z"/><path d="M24 34 C10 38 6 66 18 78 C28 72 32 52 34 42 Z" fill="${C.ribbon}"/><path d="M96 34 C110 38 114 66 102 78 C92 72 88 52 86 42 Z" fill="${C.ribbon}"/><path d="M28 44 C28 20 92 20 92 44 C94 70 80 82 60 82 C40 82 26 70 28 44 Z"/></g><circle cx="46" cy="50" r="5" fill="${O}"/><circle cx="74" cy="50" r="5" fill="${O}"/><ellipse cx="60" cy="61" rx="7" ry="5" fill="${O}"/><path d="M50 69 q10 7 20 0" fill="none" stroke="${O}" stroke-width="4" stroke-linecap="round"/>`,
});

/** The game on her stream: a misty wood at night with a campfire. Moves by itself (fog, flames, eyes). Fill its box with style="width:100%;height:100%". */
export const forest = (): Drawing => ({
  viewBox: '0 0 640 360',
  fit: 'xMidYMid slice',
  body: `<rect width="640" height="360" fill="#33211b"/><circle cx="470" cy="78" r="44" fill="${C.cream}"/><circle cx="455" cy="70" r="7" fill="#e4d3b8"/><circle cx="484" cy="92" r="10" fill="#e4d3b8"/><path d="M0 250 L40 90 L70 250 L104 60 L146 250 L190 118 L226 250 L262 84 L306 250 L356 130 L392 250 L436 70 L478 250 L520 110 L558 250 L600 74 L640 250 V360 H0 Z" fill="#2b2a1d"/><path class="fog" d="M-80 236 C40 206 150 262 280 232 C420 200 520 262 720 226 V300 H-80 Z" fill="#6b5348" opacity=".55"/><path d="M0 292 C120 262 280 280 380 288 C480 296 580 272 640 284 V360 H0 Z" fill="#221510"/><g class="spook"><path d="M340 191 Q353 187 361 200 Q347 204 340 191 Z M388 191 Q375 187 367 200 Q381 204 388 191 Z" fill="${C.gold}"/><path d="M351 191.500 Q353.500 196 352 201 Q349.500 196 351 191.500 Z M377 191.500 Q374.500 196 376 201 Q378.500 196 377 191.500 Z" fill="#221510"/></g><g class="fire"><path d="M150 318 L236 300 M150 300 L236 318" stroke="#7a4a35" stroke-width="13" stroke-linecap="round"/><path class="flame" d="M193 306 C160 296 168 262 186 246 C186 262 200 262 200 236 C222 256 226 294 193 306 Z" fill="${C.ribbon}"/><path class="flame" d="M194 306 C176 300 182 278 192 268 C194 278 204 280 204 266 C214 280 212 300 194 306 Z" fill="${C.gold}"/></g>`,
});

// Things chat throws (Bonk), as stickers. All 100 by 100.
const item = (body: string) => (): Drawing => ({
  viewBox: '0 0 100 100',
  body: `<g stroke="${O}" stroke-width="5.5" stroke-linejoin="round" stroke-linecap="round">${body}</g>`,
});
export const tomato = item(
  `<path d="M50 28 C22 16 8 38 10 58 C13 82 33 93 50 93 C67 93 87 82 90 58 C92 38 78 16 50 28 Z" fill="#d9534a"/><path d="M23 52 C23 43 28 37 35 35" fill="none" stroke="#f6b3a6"/><path d="M50 34 C42 36 33 32 28 23 C37 23 43 21 47 23 C45 16 47 10 53 6 C56 12 56 18 55 22 C61 18 67 18 74 23 C68 32 59 36 50 34 Z" fill="${C.sageDark}"/>`,
);
export const boot = item(
  `<path d="M34 16 H64 V54 C64 61 71 64 79 66 C91 69 93 78 91 87 H34 Z" fill="${C.gold}"/><path d="M29 85 H93 V95 H29 Z" fill="${C.berry}"/><path d="M29 7 H69 V22 H29 Z" fill="${C.paper}"/><path d="M44 34 V60" fill="none" stroke="#fbe6a8"/>`,
);
export const duck = item(
  `<path d="M9 54 C20 62 34 60 43 53 H68 C85 54 93 63 89 77 C85 91 69 95 50 95 C26 95 9 80 9 54 Z" fill="${C.gold}"/><circle cx="62" cy="33" r="23" fill="${C.gold}"/><path d="M79 30 C91 27 97 34 92 41 C87 46 80 44 77 41 Z" fill="#e58f4a"/><path d="M33 70 C42 63 56 63 63 71 C56 82 40 82 33 70 Z" fill="${C.goldDark}"/><circle cx="67" cy="28" r="2.6" fill="${O}"/>`,
);
export const fish = item(
  `<path d="M8 50 C22 22 56 21 74 43 L93 27 C89 42 89 58 93 73 L74 57 C56 79 22 78 8 50 Z" fill="${C.ribbon}"/><path d="M42 34 C50 44 50 56 42 66" fill="none"/><path d="M50 27 C56 14 68 14 72 18 C70 26 68 32 66 35 Z" fill="#d98f7e"/><circle cx="26" cy="46" r="2.6" fill="${O}"/>`,
);
export const pillow = item(
  `<path d="M12 24 C30 31 70 31 88 24 C93 33 87 40 87 50 C87 60 93 67 88 76 C70 69 30 69 12 76 C7 67 13 60 13 50 C13 40 7 33 12 24 Z" fill="${C.blush}"/><path d="M32 38 C37 44 37 56 32 62 M68 38 C63 44 63 56 68 62" fill="none" stroke="#fbe0d8"/>`,
);
export const baguette = item(
  `<g transform="rotate(-38 50 50)"><rect x="-1" y="35" width="102" height="30" rx="15" fill="#dca765"/><path d="M20 42 L30 58 M42 42 L52 58 M64 42 L74 58" fill="none" stroke="#fbe6c4"/></g>`,
);
export const newspaper = item(
  `<g transform="rotate(-24 50 50)"><rect x="4" y="32" width="92" height="36" rx="9" fill="${C.paper}"/><path d="M96 41 C82 41 82 59 96 59" fill="none"/><path d="M18 44 H52 M18 56 H66" fill="none" stroke="#b79c86"/><path d="M60 32 V68" stroke="${C.berry}" fill="none"/></g>`,
);
export const hammer = item(
  `<g transform="translate(50 50) scale(0.86) rotate(38) translate(-50 -48)"><rect x="43" y="40" width="14" height="60" rx="7" fill="${C.gold}"/><rect x="22" y="10" width="56" height="34" rx="5" fill="#d9534a"/><rect x="10" y="4" width="18" height="46" rx="8" fill="${C.ribbon}"/><rect x="72" y="4" width="18" height="46" rx="8" fill="${C.ribbon}"/><path d="M40 18 H60" fill="none" stroke="#f6b3a6"/></g>`,
);
/** Bits. tone: 1 | 100 | 1000 | 5000 | 10000 */
export const gem = ({ tone = '100' }: Look = {}): Drawing => {
  const GEMS: Record<string, [string, string, string]> = {
    1: ['#c9bfb6', '#e8e0d6', '#a3978c'],
    100: ['#b48cff', '#d9c5ff', '#8e63e0'],
    1000: ['#6fc9a4', '#b6ead2', '#45a37d'],
    5000: ['#7fb6e8', '#c3def7', '#548fc6'],
    10000: ['#e0655c', '#f6b3a6', '#b8423b'],
  };
  const [a, b, c] = GEMS[tone] ?? ['#b48cff', '#d9c5ff', '#8e63e0'];
  return {
    viewBox: '0 0 100 100',
    body: `<path d="M50 5 L86 50 L50 95 L14 50 Z" fill="${a}"/><path d="M50 5 L64 50 L50 95 L86 50 Z" fill="${c}"/><path d="M50 5 L36 50 L14 50 Z" fill="${b}"/><path d="M50 5 L86 50 L50 95 L14 50 Z M14 50 H86" fill="none" stroke="${O}" stroke-width="5.5" stroke-linejoin="round"/>`,
  };
};

export const ART: Record<string, (look?: Look) => Drawing> = {
  forest,
  tomato,
  boot,
  duck,
  fish,
  pillow,
  baguette,
  newspaper,
  hammer,
  gem,
  frog,
  peek,
  pad,
  'pad-top': padTop,
  leaf,
  blossom,
  lotus,
  reeds,
  dragonfly,
  star,
  sparkle,
  mushroom,
  vine,
  cloud,
  ribbit,
  fly,
  zzz,
  nala,
};
