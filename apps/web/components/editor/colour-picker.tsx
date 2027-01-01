'use client';

import {
  useEffect,
  useId,
  useState,
  type CSSProperties,
  type KeyboardEvent as KeyDown,
  type PointerEvent as PointerDown,
} from 'react';
import { Pipette } from 'lucide-react';
import { fromHsv, hexOf, readHex, rgbOf, toHsv, type Hex, type Hsv } from '../../lib/editor/colour';
import { follow } from './drag';

/** Chrome, Edge and Opera: a click anywhere on the screen gives the colour there. */
type Dropper = new () => { open(): Promise<{ sRGBHex: string }> };
const dropper = () => (window as unknown as { EyeDropper?: Dropper }).EyeDropper;

/** What can be typed. While it isn't a colour yet, nothing happens. */
function Field({
  label,
  name,
  value,
  read,
  onChange,
  onDone,
}: {
  label: string;
  name: string;
  value: string;
  read: (text: string) => Hex | null;
  onChange: (colour: Hex) => void;
  onDone: () => void;
}) {
  const [draft, setDraft] = useState<string | null>(null);
  return (
    <label className="ed-typed">
      <span aria-hidden>{label}</span>
      <input
        className="n-input"
        aria-label={name}
        inputMode={label === 'Hex' ? undefined : 'numeric'}
        spellCheck={false}
        autoComplete="off"
        value={draft ?? value}
        onFocus={(event) => event.currentTarget.select()}
        onChange={(event) => {
          setDraft(event.target.value);
          const colour = read(event.target.value);
          if (colour) onChange(colour);
        }}
        onKeyDown={(event) => event.key === 'Enter' && event.currentTarget.blur()}
        onBlur={() => {
          setDraft(null);
          onDone();
        }}
      />
    </label>
  );
}

/** A colour: on the wheel, as red, green and blue, or taken from the screen. */
export function ColourPicker({
  label,
  value,
  onChange,
  onDone,
}: {
  label: string;
  value: Hex;
  /** Called all the time while it is dragged, and `onDone` after that. */
  onChange: (colour: Hex) => void;
  onDone: () => void;
}) {
  // Of grey and black the place on the wheel can't be told from the colour, so it is kept.
  const [kept, setKept] = useState<Hsv>(() => toHsv(rgbOf(value)));
  const now = hexOf(fromHsv(kept)) === value ? kept : toHsv(rgbOf(value));
  const [hue, strong, bright] = now;
  const hint = useId();
  const [canDrop, setCanDrop] = useState(false);
  useEffect(() => setCanDrop(Boolean(dropper())), []);

  const pick = (to: Hsv) => {
    setKept(to);
    onChange(hexOf(fromHsv(to)));
  };
  // On a black wheel every spot is black: a press there wants the colour.
  const light = bright < 0.05 ? 1 : bright;
  const press = (event: PointerDown<HTMLDivElement>) => {
    if (event.button !== 0) return;
    // No text gets marked, and what was typed is done before the drag begins.
    event.preventDefault();
    event.currentTarget.focus({ preventScroll: true });
    const { left, top, width, height } = event.currentTarget.getBoundingClientRect();
    const to = ({ clientX, clientY }: { clientX: number; clientY: number }) => {
      const x = clientX - left - width / 2;
      const y = clientY - top - height / 2;
      const turn = (Math.atan2(x, -y) * 180) / Math.PI;
      pick([(turn + 360) % 360, Math.min(1, Math.hypot(x, y) / (width / 2)), light]);
    };
    to(event);
    follow(to, onDone);
  };
  const keys = (event: KeyDown) => {
    const by = event.shiftKey ? 5 : 1;
    const step = {
      ArrowRight: [3 * by, 0],
      ArrowLeft: [-3 * by, 0],
      ArrowUp: [0, 0.02 * by],
      ArrowDown: [0, -0.02 * by],
    }[event.key];
    if (!step || event.ctrlKey || event.metaKey || event.altKey) return;
    event.preventDefault();
    event.stopPropagation();
    pick([(hue + step[0]! + 360) % 360, Math.min(1, Math.max(0, strong + step[1]!)), light]);
  };
  const drop = async () => {
    const Tool = dropper();
    if (!Tool) return;
    try {
      const colour = readHex((await new Tool().open()).sRGBHex);
      if (colour) onChange(colour);
      onDone();
    } catch {
      // Esc was pressed.
    }
  };
  const rgb = rgbOf(value);
  const turn = (hue * Math.PI) / 180;
  return (
    <div className="ed-colour" role="group" aria-label={label}>
      <div
        className="ed-wheel"
        role="slider"
        tabIndex={0}
        aria-label="Colour wheel"
        aria-describedby={hint}
        aria-valuemin={0}
        aria-valuemax={360}
        aria-valuenow={Math.round(hue)}
        aria-valuetext={`${value}, ${Math.round(strong * 100)}% strong`}
        style={{ '--dark': 1 - bright } as CSSProperties}
        onPointerDown={press}
        onKeyDown={keys}
        onKeyUp={onDone}
      >
        <i
          style={{
            left: `${50 + Math.sin(turn) * strong * 50}%`,
            top: `${50 - Math.cos(turn) * strong * 50}%`,
            background: value,
          }}
        />
      </div>
      <span id={hint} className="sr">
        Left and right change the colour, up and down how strong it is.
      </span>
      <div className="ed-colour-side">
        <div className="ed-typeds">
          {(['R', 'G', 'B'] as const).map((each, i) => (
            <Field
              key={each}
              label={each}
              name={['Red', 'Green', 'Blue'][i]!}
              value={String(rgb[i])}
              read={(text) => {
                const n = /^\d{1,3}$/.test(text.trim()) ? Number(text) : 256;
                if (n > 255) return null;
                return hexOf([i === 0 ? n : rgb[0], i === 1 ? n : rgb[1], i === 2 ? n : rgb[2]]);
              }}
              onChange={onChange}
              onDone={onDone}
            />
          ))}
        </div>
        <Field
          label="Hex"
          name="Colour code"
          value={value}
          read={readHex}
          onChange={onChange}
          onDone={onDone}
        />
        {canDrop && (
          <button type="button" className="n-btn n-btn-sm" onClick={() => void drop()}>
            <Pipette aria-hidden className="i" size={15} />
            Pick from screen
          </button>
        )}
      </div>
      <label className="ed-slide">
        <span>
          Brightness <b className="num">{Math.round(bright * 100)}%</b>
        </span>
        <input
          type="range"
          className="n-range"
          min={0}
          max={100}
          value={Math.round(bright * 100)}
          style={{ '--v': `${bright * 100}%` } as CSSProperties}
          onChange={(event) => pick([hue, strong, Number(event.target.value) / 100])}
          onPointerUp={onDone}
          onBlur={onDone}
        />
      </label>
    </div>
  );
}
