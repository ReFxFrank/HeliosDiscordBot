'use client';

import { useEffect, useId, useRef, useState, type CSSProperties, type ReactNode } from 'react';
import { useEditor } from './use-editor';

/** A button that opens a small box right over it, or under it near the top of the window. Esc or a press elsewhere closes it. */
export function Pop({
  button,
  label,
  className,
  disabled,
  title,
  children,
}: {
  button: ReactNode;
  label: string;
  className: string;
  disabled?: boolean;
  title?: string;
  children: ReactNode | ((close: () => void) => ReactNode);
}) {
  const id = useId();
  const box = useRef<HTMLDivElement>(null);
  const trigger = useRef<HTMLButtonElement>(null);
  const [open, setOpen] = useState(false);

  const place = () => {
    const at = trigger.current?.getBoundingClientRect();
    if (!at || !box.current) return;
    box.current.style.left = `${Math.max(8, at.left)}px`;
    const under = at.top < window.innerHeight / 2;
    box.current.style.top = under ? `${at.bottom + 8}px` : 'auto';
    box.current.style.bottom = under ? 'auto' : `${window.innerHeight - at.top + 8}px`;
  };
  const close = () => box.current?.hidePopover();
  useEffect(() => {
    if (disabled) box.current?.hidePopover();
  }, [disabled]);

  return (
    <>
      <button
        type="button"
        ref={trigger}
        className={className}
        disabled={disabled}
        title={title}
        aria-haspopup="dialog"
        popoverTarget={id}
      >
        {button}
      </button>
      <div
        id={id}
        ref={box}
        popover="auto"
        role="dialog"
        aria-label={label}
        className="ed-pop"
        onBeforeToggle={(event) => {
          setOpen(event.newState === 'open');
          if (event.newState === 'open') place();
        }}
      >
        {/* Only while it is open: what is in it may have work to do. */}
        {open && (typeof children === 'function' ? children(close) : children)}
      </div>
    </>
  );
}

/** Asks before something that can't be undone. */
export function Confirm({
  title,
  children,
  yes,
  no = 'Keep it',
  good,
  onYes,
  onNo,
}: {
  title: string;
  children: ReactNode;
  yes: string;
  no?: string;
  /** Nothing is lost by it. */
  good?: boolean;
  onYes: () => void;
  onNo: () => void;
}) {
  const dialog = useRef<HTMLDialogElement>(null);
  const id = useId();
  useEffect(() => {
    const box = dialog.current;
    if (box && !box.open) box.showModal();
  }, []);
  return (
    <dialog
      ref={dialog}
      className="n-leave"
      aria-labelledby={id}
      onClose={onNo}
      onClick={(event) => event.target === event.currentTarget && dialog.current?.close()}
    >
      <div data-in="sheet">
        <h2 id={id} className="n-h2">
          {title}
        </h2>
        {children}
        <div>
          <button type="button" className="n-btn" onClick={() => dialog.current?.close()}>
            {no}
          </button>
          <button
            type="button"
            className={`n-btn ${good ? 'n-btn-go' : 'n-btn-bad'}`}
            onClick={onYes}
          >
            {yes}
          </button>
        </div>
      </div>
    </dialog>
  );
}

/** The name, being changed. Enter or a press elsewhere keeps it, Esc doesn't. */
export function NameField({
  label,
  name,
  max,
  onDone,
}: {
  label: string;
  name: string;
  max: number;
  onDone: (name: string | null, byKey: boolean) => void;
}) {
  const input = useRef<HTMLInputElement>(null);
  const done = useRef(false);
  const finish = (now: string | null, byKey: boolean) => {
    if (done.current) return;
    done.current = true;
    onDone(now, byKey);
  };
  useEffect(() => input.current?.select(), []);
  return (
    <input
      ref={input}
      autoFocus
      className="n-input"
      aria-label={label}
      defaultValue={name}
      maxLength={max}
      onBlur={(event) => finish(event.target.value, false)}
      onKeyDown={(event) => {
        if (event.key === 'Enter') finish(event.currentTarget.value, true);
        if (event.key !== 'Escape') return;
        // Only this, not the whole tab.
        event.stopPropagation();
        finish(null, true);
      }}
    />
  );
}

/** A slider with what it is set to. All of one drag is one step to undo. */
/** A number to type over: it counts once it is typed in full; the up and down keys go at once. */
export function NumberBox({
  id,
  label,
  value,
  shown,
  min,
  max,
  disabled,
  className,
  onChange,
}: {
  id?: string;
  label?: string;
  value: number;
  /** The number with what belongs to it, such as a percent sign. */
  shown: string;
  min: number;
  max: number;
  disabled?: boolean;
  className: string;
  onChange: (value: number) => void;
}) {
  const { session } = useEditor();
  const [typed, setTyped] = useState<string | null>(null);
  /**
   * What it was for when it was clicked, and what was typed since. Something
   * else can be selected before it loses the focus, or it can be gone then.
   */
  const mine = useRef<{ value: number; change: typeof onChange; text: string | null } | null>(null);
  const put = (to: number) => {
    const at = mine.current;
    if (!at || !Number.isFinite(to)) return;
    const next = Math.min(max, Math.max(min, to));
    if (Math.round(next) === Math.round(at.value)) return;
    at.value = next;
    at.change(next);
  };
  const done = () => {
    const text = mine.current?.text;
    if (text) put(parseFloat(text.replace(',', '.')));
    mine.current = null;
    session.settle();
  };
  const last = useRef(done);
  useEffect(() => {
    last.current = done;
  });
  useEffect(() => () => void (mine.current && last.current()), []);
  // What was typed counts before anything that is pressed next starts from the project as it is.
  const box = useRef<HTMLInputElement>(null);
  useEffect(() => {
    const press = ({ target }: PointerEvent) => {
      if (mine.current && target !== box.current) box.current?.blur();
    };
    document.addEventListener('pointerdown', press, true);
    return () => document.removeEventListener('pointerdown', press, true);
  }, []);
  return (
    <input
      ref={box}
      id={id}
      className={className}
      inputMode="numeric"
      aria-label={label}
      style={{ '--chars': (typed ?? shown).length } as CSSProperties}
      value={typed ?? shown}
      disabled={disabled}
      onFocus={({ target }) => {
        mine.current = { value, change: onChange, text: null };
        setTyped(String(Math.round(value)));
        setTimeout(() => target.select());
      }}
      onChange={(event) => {
        setTyped(event.target.value);
        if (mine.current) mine.current.text = event.target.value;
      }}
      onBlur={() => {
        done();
        setTyped(null);
      }}
      onKeyDown={(event) => {
        if (event.key === 'Enter') event.currentTarget.blur();
        if (event.key === 'Escape') {
          event.stopPropagation();
          if (mine.current) mine.current.text = null;
          setTyped(null);
        }
        const step = { ArrowUp: 1, ArrowDown: -1 }[event.key];
        if (!step || !mine.current) return;
        event.preventDefault();
        const typedNow = parseFloat((mine.current.text ?? '').replace(',', '.'));
        const from = Number.isFinite(typedNow) ? typedNow : mine.current.value;
        mine.current.text = null;
        put(Math.round(from) + step * (event.shiftKey ? 10 : 1));
        setTyped(String(Math.round(mine.current.value)));
      }}
    />
  );
}

/** With a number beside it that can be typed over, when what it shows is that number. */
export function Slider({
  label,
  value,
  shown,
  min,
  max,
  step = 1,
  onChange,
}: {
  label: string;
  value: number;
  shown: string;
  min: number;
  max: number;
  step?: number;
  onChange: (value: number) => void;
}) {
  const { session } = useEditor();
  const id = useId();
  const at = Math.min(max, Math.max(min, value));
  return (
    <div className="ed-slide">
      <span>
        <label htmlFor={id}>{label}</label>{' '}
        {parseFloat(shown) === Math.round(value) ? (
          <NumberBox
            className="n-input num ed-number"
            label={`${label}, as a number`}
            value={value}
            shown={shown}
            min={min}
            max={max}
            onChange={onChange}
          />
        ) : (
          <b className="num">{shown}</b>
        )}
      </span>
      <input
        id={id}
        type="range"
        className="n-range"
        min={min}
        max={max}
        step={step}
        value={at}
        aria-valuetext={shown}
        style={{ '--v': `${((at - min) / (max - min)) * 100}%` } as CSSProperties}
        onChange={(event) => onChange(Number(event.target.value))}
        onPointerUp={() => session.settle()}
        onBlur={() => session.settle()}
      />
    </div>
  );
}

/** Something that is on or off, with its settings under it while it is on. */
export function Switched({
  name,
  about,
  on,
  onTurn,
  children,
}: {
  name: string;
  about: string;
  on: boolean;
  onTurn: (on: boolean) => void;
  children: ReactNode;
}) {
  return (
    <div className="ed-fx" data-on={on ? '' : undefined}>
      <div>
        <span className="ed-about">
          <b>{name}</b>
          <small>{about}</small>
        </span>
        <button
          type="button"
          role="switch"
          aria-checked={on}
          aria-label={name}
          className="n-switch"
          onClick={() => onTurn(!on)}
        />
      </div>
      {on && children}
    </div>
  );
}

/** One of a few, as buttons beside each other. */
export function Choices<T extends string>({
  label,
  options,
  on,
  onPick,
}: {
  label: string;
  options: readonly (readonly [T, string])[];
  on: T;
  onPick: (id: T) => void;
}) {
  return (
    <fieldset className="ed-choices ed-live">
      <legend>{label}</legend>
      <div>
        {options.map(([id, name]) => (
          <button
            key={id}
            type="button"
            className="n-pick"
            aria-pressed={id === on}
            onClick={() => onPick(id)}
          >
            {name}
          </button>
        ))}
      </div>
    </fieldset>
  );
}
