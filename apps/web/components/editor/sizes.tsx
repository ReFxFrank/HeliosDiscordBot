'use client';

import { useState } from 'react';
import { Check, EllipsisVertical, Pencil, Save, Trash2 } from 'lucide-react';
import { backOf, layoutOf } from '../../lib/editor/layouts';
import {
  CANVAS_MAX,
  CANVAS_MIN,
  LAYOUT_NAME_MAX,
  type Canvas,
  type SavedLayout,
} from '../../lib/editor/model';
import { Background } from './background';
import { Confirm, Pop } from './parts';
import { useEditor } from './use-editor';

/** In the Layout tab: the sizes for a picture. Across, upright, or any other, to keep under a name. */

const USUAL: readonly { name: string; size: Canvas }[] = [
  { name: 'Horizontal', size: { w: 1920, h: 1080 } },
  { name: 'Vertical', size: { w: 1080, h: 1920 } },
];
const FIRST: Canvas = { w: 500, h: 500 };
const told = ({ w, h }: Canvas) => `${w} × ${h}`;
const alike = (a: Canvas | null | undefined, b: Canvas) => a?.w === b.w && a.h === b.h;

/** How it looks, in a box that is as big for each. */
const Shape = ({ size: { w, h } }: { size: Canvas }) => (
  <span className="ed-size" aria-hidden>
    <svg viewBox={`0 0 ${w} ${h}`}>
      <rect width={w} height={h} rx={Math.max(w, h) / 40} vectorEffect="non-scaling-stroke" />
    </svg>
  </span>
);

const sideOf = (text: string): number | null => {
  const n = Number(text.trim().replace(/px$/i, ''));
  return Number.isInteger(n) && n >= CANVAS_MIN && n <= CANVAS_MAX ? n : null;
};

/** Asks for a name. */
function Name({
  title,
  first,
  onDone,
  onClose,
}: {
  title: string;
  first: string;
  onDone: (name: string) => void;
  onClose: () => void;
}) {
  const [name, setName] = useState(first);
  const done = () => name.trim() && onDone(name.trim());
  return (
    <Confirm title={title} yes="Save" no="Cancel" good onYes={done} onNo={onClose}>
      <label className="ed-field">
        Name
        <input
          className="n-input"
          value={name}
          maxLength={LAYOUT_NAME_MAX}
          autoFocus
          onFocus={({ target }) => target.select()}
          onChange={(event) => setName(event.target.value)}
          onKeyDown={(event) => event.key === 'Enter' && done()}
        />
      </label>
    </Confirm>
  );
}

const More = ({ of }: { of: string }) => (
  <>
    <EllipsisVertical aria-hidden className="i" size={17} />
    <span className="sr">More for {of}</span>
  </>
);

export function Sizes() {
  const { session, state } = useEditor();
  const doc = state.history.now;
  const on = doc.shape === 'picture' ? doc.size : null;
  const saved = state.layouts.filter((each) => each.shape === 'picture' && each.layout.size);
  return (
    <>
      <section className="ed-sec">
        <h3>Ready-made</h3>
        <ul className="ed-grid ed-sizes">
          {USUAL.map(({ name, size }) => (
            <li key={name}>
              <button
                type="button"
                className="ed-use"
                aria-pressed={alike(on, size)}
                onClick={() => session.useFrame(size)}
              >
                <Shape size={size} />
                <span>{name}</span>
                <small className="num">{told(size)}</small>
              </button>
            </li>
          ))}
        </ul>
      </section>
      <Custom key={on ? told(on) : ''} on={on ?? null} />
      {saved.length > 0 && (
        <section className="ed-sec">
          <h3>My sizes</h3>
          <ul className="ed-list ed-mines">
            {saved.map((each) => (
              <Mine key={each.id} saved={each} on={alike(on, each.layout.size!)} />
            ))}
          </ul>
        </section>
      )}
      {on ? (
        <Background
          behind={backOf(layoutOf(doc, null))}
          areas={[]}
          now={null}
          pieces={null}
          waits={false}
        />
      ) : (
        <p className="n-hint">
          Choose a size to make a picture. What is on your canvas comes along, and Undo brings the
          video back.
        </p>
      )}
    </>
  );
}

/** Exact numbers. They are only kept with Save, under the three dots. */
function Custom({ on }: { on: Canvas | null }) {
  const { session } = useEditor();
  const start = on ?? FIRST;
  const [w, setW] = useState(String(start.w));
  const [h, setH] = useState(String(start.h));
  const [naming, setNaming] = useState(false);
  const [width, height] = [sideOf(w), sideOf(h)];
  const size = width && height ? { w: width, h: height } : null;
  const mine = on !== null && !USUAL.some((each) => alike(on, each.size));
  const field = (label: string, value: string, bad: boolean, put: (to: string) => void) => (
    <label className="ed-field">
      {label}
      <input
        className="n-input num"
        inputMode="numeric"
        value={value}
        aria-invalid={bad}
        onFocus={({ target }) => target.select()}
        onChange={(event) => put(event.target.value)}
      />
    </label>
  );
  return (
    <>
      <form
        className="ed-custom"
        aria-label="Custom size"
        data-on={mine ? '' : undefined}
        onSubmit={(event) => {
          event.preventDefault();
          if (size) session.useFrame(size);
        }}
      >
        <div>
          <h3>Custom</h3>
          <Pop
            label="More for this size"
            className="n-btn n-btn-ghost n-btn-sm n-btn-icon"
            title="More"
            button={<More of="this size" />}
          >
            {(close) => (
              <div className="ed-menu">
                <button
                  type="button"
                  disabled={!size}
                  onClick={() => {
                    close();
                    setNaming(true);
                  }}
                >
                  <Save aria-hidden className="i" size={16} />
                  Save
                </button>
              </div>
            )}
          </Pop>
        </div>
        <div className="ed-ends">
          {field('Width in pixels', w, !width, setW)}
          {field('Height in pixels', h, !height, setH)}
        </div>
        {!size && (
          <p className="ed-warn">
            Use whole numbers from {CANVAS_MIN} to {CANVAS_MAX}.
          </p>
        )}
        <button type="submit" className="n-btn n-btn-sm" disabled={!size || alike(on, size)}>
          {size && alike(on, size) ? (
            <>
              <Check aria-hidden className="i" size={16} />
              In use
            </>
          ) : (
            'Use this size'
          )}
        </button>
        <p className="n-hint">To use a size again later, press the three dots and then Save.</p>
      </form>
      {naming && size && (
        <Name
          title="Save this size"
          first={told(size)}
          onClose={() => setNaming(false)}
          onDone={(name) => {
            setNaming(false);
            void session.saveSize(name, size);
          }}
        />
      )}
    </>
  );
}

function Mine({ saved: { id, name, layout }, on }: { saved: SavedLayout; on: boolean }) {
  const { session } = useEditor();
  const [asking, setAsking] = useState<'name' | 'delete' | null>(null);
  const size = layout.size!;
  return (
    <li className="ed-mine" data-on={on ? '' : undefined}>
      <button
        type="button"
        className="ed-use"
        aria-pressed={on}
        aria-label={`Use ${name}`}
        onClick={() => session.useFrame(size)}
      >
        <Shape size={size} />
      </button>
      <span className="ed-about">
        <b className="cut" title={name}>
          {name}
        </b>
        <small className="num">{told(size)}</small>
      </span>
      <Pop
        label={`More for ${name}`}
        className="n-btn n-btn-ghost n-btn-sm n-btn-icon"
        title="More"
        button={<More of={name} />}
      >
        {(close) => (
          <div className="ed-menu">
            {(
              [
                ['name', 'Rename', Pencil],
                ['delete', 'Delete', Trash2],
              ] as const
            ).map(([what, label, Icon]) => (
              <button
                key={what}
                type="button"
                onClick={() => {
                  close();
                  setAsking(what);
                }}
              >
                <Icon aria-hidden className="i" size={16} />
                {label}
              </button>
            ))}
          </div>
        )}
      </Pop>
      {asking === 'name' && (
        <Name
          title="Rename this size"
          first={name}
          onClose={() => setAsking(null)}
          onDone={(to) => {
            setAsking(null);
            void session.saveSize(to, size, id);
          }}
        />
      )}
      {asking === 'delete' && (
        <Confirm
          title="Delete this size?"
          yes="Delete"
          onYes={() => {
            setAsking(null);
            void session.deleteLayout(id);
          }}
          onNo={() => setAsking(null)}
        >
          <p>“{name}” goes away from this list. Projects that use it stay exactly as they are.</p>
        </Confirm>
      )}
    </li>
  );
}
