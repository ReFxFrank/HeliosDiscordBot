import type { CSSProperties, ReactNode } from 'react';
import { ArrowLeft } from 'lucide-react';
import { Art } from '../pond/art';
import { BigName } from '../pond/big-name';
import { nightFonts } from '../pond/night-fonts';
import { Pond } from '../pond/pond';
import './sign-in.css';

/** Where somebody signs in to the dashboard. `children` is the button. */
export function SignInPage({
  brand,
  site,
  children,
}: {
  brand: string;
  /** The public site's host name, when there is one to go back to. */
  site: string | null;
  children: ReactNode;
}) {
  return (
    <Pond className={`night ${nightFonts}`}>
      <main className="si" data-water-zone="1">
        <svg
          className="si-sky"
          viewBox="0 0 1440 500"
          preserveAspectRatio="xMidYMid slice"
          aria-hidden="true"
        >
          <g fill="#53645e">
            <circle cx="92" cy="96" r="2" />
            <circle cx="188" cy="214" r="1.6" />
            <circle cx="246" cy="58" r="2.4" />
            <circle cx="334" cy="292" r="1.8" />
            <circle cx="402" cy="44" r="1.6" />
            <circle cx="438" cy="238" r="2" />
            <circle cx="566" cy="28" r="2" />
            <circle cx="862" cy="36" r="1.7" />
            <circle cx="982" cy="262" r="2.1" />
            <circle cx="1050" cy="52" r="2" />
            <circle cx="1118" cy="222" r="1.6" />
            <circle cx="1206" cy="96" r="2.4" />
            <circle cx="1292" cy="244" r="1.8" />
            <circle cx="1372" cy="66" r="2" />
            <circle cx="60" cy="320" r="1.8" />
            <circle cx="1390" cy="330" r="1.6" />
          </g>
          <g fill="#d9cfae">
            <path d="M150 132 C151 139 154 142 161 143 C154 144 151 147 150 154 C149 147 146 144 139 143 C146 142 149 139 150 132 Z" />
            <path d="M1262 150 C1263 157 1266 160 1273 161 C1266 162 1263 165 1262 172 C1261 165 1258 162 1251 161 C1258 160 1261 157 1262 150 Z" />
            <path d="M372 150 C372.7 155 375 157 380 158 C375 159 372.7 161 372 166 C371.3 161 369 159 364 158 C369 157 371.3 155 372 150 Z" />
          </g>
        </svg>
        <span className="si-moon" aria-hidden="true">
          <svg viewBox="0 0 200 200">
            <circle cx="100" cy="100" r="98" fill="#f0e6cd" />
            <g fill="#dccfae">
              <circle cx="58" cy="70" r="13" />
              <circle cx="146" cy="58" r="19" />
              <circle cx="38" cy="116" r="8" />
              <circle cx="166" cy="108" r="9" />
              <circle cx="96" cy="30" r="7" />
              <circle cx="84" cy="150" r="15" />
            </g>
          </svg>
        </span>
        <span className="si-bank" aria-hidden="true">
          <svg viewBox="0 0 1500 230" preserveAspectRatio="xMidYMax slice">
            <path
              d="M0 230 V150 L26 86 L52 150 L86 52 L122 150 L160 78 L194 150 L232 98 L262 160 L304 66 L344 168 L380 104 L412 174 L450 124 L482 186 L540 196 L640 206 L860 206 L960 196 L1018 186 L1050 120 L1086 172 L1122 92 L1160 166 L1200 60 L1240 154 L1276 96 L1308 150 L1346 46 L1386 150 L1420 84 L1450 146 L1476 70 L1500 140 V230 Z"
              fill="#14231c"
            />
            <path
              d="M0 230 V186 C140 166 300 176 420 200 C560 224 640 222 750 222 C860 222 960 224 1090 200 C1220 176 1360 166 1500 188 V230 Z"
              fill="#1a3026"
            />
          </svg>
        </span>
        <div className="si-water" aria-hidden="true">
          <canvas data-water="night" />
        </div>
        <svg className="si-path" viewBox="0 0 460 420" aria-hidden="true">
          <g className="glim">
            <rect x="66" y="8" width="328" height="8" rx="4" fill="#e3d9bd" />
            <rect x="98" y="26" width="266" height="8" rx="4" fill="#b9b698" />
            <rect x="60" y="46" width="310" height="8" rx="4" fill="#8d9a80" />
            <rect x="120" y="68" width="250" height="8" rx="4" fill="#64806a" />
            <rect x="40" y="96" width="160" height="7" rx="3.5" fill="#466555" />
            <rect x="286" y="110" width="128" height="7" rx="3.5" fill="#466555" />
          </g>
        </svg>
        <canvas className="si-flies" data-fireflies="16" aria-hidden="true" />
        <span className="si-reed si-reed-l" aria-hidden="true">
          <Art n="reeds" h={352} />
        </span>
        <span className="si-reed si-reed-r" aria-hidden="true">
          <span>
            <Art n="reeds" h={306} />
          </span>
        </span>
        <div className="si-top">
          {site && (
            <a className="si-back" href="/">
              <ArrowLeft aria-hidden className="i" size={18} />
              {site}
            </a>
          )}
        </div>
        <h1 className="si-name" aria-label={brand}>
          {brand.split(' ').map((word) => (
            <BigName key={word} t={word} as="span" />
          ))}
        </h1>
        <div className="si-pads" aria-hidden>
          <div
            className="si-one si-home"
            style={{ '--x': '50%', '--y': '46px', '--w': '330px' } as CSSProperties}
          >
            <span className="lift">
              <span className="bob" data-float="7" data-sway="0.8">
                <Art n="pad" />
                <span className="si-frog">
                  <Art n="frog" wear="glasses" />
                </span>
                <span className="si-lamp" aria-hidden="true">
                  <svg viewBox="0 0 60 92">
                    <path
                      d="M16 22 C16 -2 44 -2 44 22"
                      fill="none"
                      stroke="#4a2c24"
                      strokeWidth="5"
                    />
                    <path
                      d="M12 26 H48 L53 78 H7 Z"
                      fill="#f3c969"
                      stroke="#4a2c24"
                      strokeWidth="6"
                      strokeLinejoin="round"
                    />
                    <path
                      className="wick"
                      d="M30 40 C40 52 40 66 30 68 C20 66 20 52 30 40 Z"
                      fill="#fffaf0"
                    />
                    <path
                      d="M8 24 H52 V32 H8 Z M4 76 H56 V86 H4 Z"
                      fill="#9b4a3c"
                      stroke="#4a2c24"
                      strokeWidth="5"
                      strokeLinejoin="round"
                    />
                  </svg>
                </span>
              </span>
            </span>
          </div>
        </div>
        <div className="si-ask" data-in="rise">
          <p className="lead">Everything {brand} does on Discord and Twitch, in one place.</p>
          {children}
          <p className="n-hint">For people who help run a server.</p>
        </div>
      </main>
    </Pond>
  );
}
