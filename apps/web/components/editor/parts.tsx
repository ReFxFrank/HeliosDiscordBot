'use client';

import { useEffect, useId, useRef, useState, type ReactNode } from 'react';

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
  onYes,
  onNo,
}: {
  title: string;
  children: ReactNode;
  yes: string;
  no?: string;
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
          <button type="button" className="n-btn n-btn-bad" onClick={onYes}>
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
