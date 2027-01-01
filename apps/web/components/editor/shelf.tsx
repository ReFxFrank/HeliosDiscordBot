'use client';

import {
  createContext,
  useContext,
  useEffect,
  useMemo,
  useRef,
  useState,
  type ReactNode,
} from 'react';
import {
  Check,
  EllipsisVertical,
  FolderPlus,
  Pencil,
  Play,
  Plus,
  Square,
  Trash2,
} from 'lucide-react';
import { ACCEPT, pickFiles, type Picked } from '../../lib/editor/handles';
import {
  clock,
  COLLECTION_ITEMS_MAX,
  COLLECTION_NAME_MAX,
  newId,
  SHELF_KIND,
  TICKS,
  type Asset,
  type Collection,
  type FileShelf,
  type Kind,
  type Shelf,
} from '../../lib/editor/model';
import type { Session, State } from '../../lib/editor/session';
import { Figures, SelectedElement } from './element';
import { dragOut, FileMenu, FileName, MovingThumb, Status, Thumb } from './files';
import { Confirm, Pop } from './parts';
import { useEditor } from './use-editor';

/**
 * The tabs that keep things for every project, Elements and Audios: what is in
 * them, and the collections it is sorted into. The Layout tab has collections too.
 */

interface View {
  /** The collection that is showing; null for everything. */
  open: string | null;
  /** The collection that is being made or changed. Nothing is saved before Done. */
  draft: Collection | null;
  /** What was in it when changing it began. */
  was: readonly string[];
  /** In Elements: the ready-made shapes show, instead of her own pictures. */
  shapes: boolean;
}
const START: View = { open: null, draft: null, was: [], shapes: false };

const Views = createContext<{
  views: Partial<Record<Shelf, View>>;
  set: (tab: Shelf, patch: Partial<View>) => void;
} | null>(null);

/** Around the whole editor, so half a collection survives a look at another tab. */
export function Shelves({ children }: { children: ReactNode }) {
  const [views, setViews] = useState<Partial<Record<Shelf, View>>>({});
  const value = useMemo(
    () => ({
      views,
      set: (tab: Shelf, patch: Partial<View>) =>
        setViews((was) => ({ ...was, [tab]: { ...(was[tab] ?? START), ...patch } })),
    }),
    [views],
  );
  return <Views value={value}>{children}</Views>;
}

/** Brings files into a tab, and into the collection that is showing there. */
async function bringIn(
  session: Session,
  tab: FileShelf,
  open: string | null,
  files: readonly Picked[],
): Promise<void> {
  const all = await session.import(files, null);
  const kindOf = (id: string) => session.state.assets.get(id)?.kind;
  const ids = all.filter((id) => kindOf(id) === SHELF_KIND[tab]);
  const elsewhere = [...new Set(all.map(kindOf))].filter(
    (kind) => kind && kind !== SHELF_KIND[tab],
  );
  if (elsewhere.length) {
    const tabs = elsewhere.map((kind) => HOME[kind!]).join(' and ');
    session.say(`What isn’t ${WORDS[tab].one} was saved under ${tabs}.`);
  }
  const into = session.state.collections.find((each) => each.id === open);
  if (!into || !ids.length) return;
  const items = [...new Set([...into.items, ...ids])].slice(0, COLLECTION_ITEMS_MAX);
  if (items.length > into.items.length) await session.saveCollection({ ...into, items });
}

export function useShelf(tab: Shelf) {
  const { session, state } = useEditor();
  const all = useContext(Views);
  if (!all) throw new Error('useShelf needs Shelves around it.');
  const { open, draft, was, shapes } = all.views[tab] ?? START;
  const collections = state.collections.filter((each) => each.tab === tab);
  const showing = collections.find((each) => each.id === open) ?? null;
  return {
    collections,
    showing,
    draft,
    was,
    shapes,
    set: (patch: Partial<View>) => all.set(tab, patch),
    bringIn: async (files: readonly Picked[]) => {
      if (tab !== 'layout')
        await bringIn(session, tab, draft ? null : (showing?.id ?? null), files);
    },
  };
}

/** Whether something in a collection is still there. */
const isThere = (state: State, tab: Shelf) => (id: string) =>
  tab === 'layout' ? state.layouts.some((each) => each.id === id) : state.assets.has(id);

/** Where each kind of file is kept. */
const HOME: Record<Kind, string> = {
  video: 'Videos, My files',
  image: 'Elements',
  audio: 'Audios',
};

const WORDS = {
  elements: {
    one: 'a picture',
    none: 'Import stickers, tags and other pictures. They stay here for all your videos.',
    pick: 'Click everything that belongs in it.',
    example: 'Twitch tags',
  },
  audios: {
    one: 'a sound',
    none: 'Import sound effects and music. They stay here for all your videos.',
    pick: 'Tick everything that belongs in it.',
    example: 'Jump scares',
  },
  layout: { pick: 'Click every layout that belongs in it.', example: 'Horror games' },
};

/** The part that stays put: import and a new collection, or the one being made. */
export function ShelfTop({ tab }: { tab: FileShelf }) {
  const { showing, draft, shapes, set, bringIn: take } = useShelf(tab);
  if (draft) return <DraftTop key={draft.id} tab={tab} draft={draft} />;
  const row = (
    <div className="ed-row">
      <button
        type="button"
        className="n-btn n-btn-sm"
        onClick={() => void pickFiles(ACCEPT[SHELF_KIND[tab]]).then(take)}
      >
        <Plus aria-hidden className="i" size={16} />
        Import
      </button>
      <NewCollection tab={tab} />
      {showing && <span className="sr">Imported files go into {showing.name}.</span>}
    </div>
  );
  if (tab !== 'elements') return row;
  return (
    <>
      <div className="ed-chips" role="group" aria-label="What to show">
        {[
          { name: 'My pictures', on: false },
          { name: 'Shapes', on: true },
        ].map(({ name, on }) => (
          <button
            key={name}
            type="button"
            className="n-pick"
            aria-pressed={shapes === on}
            onClick={() => set({ shapes: on })}
          >
            {name}
          </button>
        ))}
      </div>
      {!shapes && row}
    </>
  );
}

export function NewCollection({ tab }: { tab: Shelf }) {
  const { set } = useShelf(tab);
  return (
    <button
      type="button"
      className="n-btn n-btn-sm"
      onClick={() => set({ draft: { id: newId(), tab, name: '', items: [] }, was: [] })}
    >
      <FolderPlus aria-hidden className="i" size={16} />
      Create collection
    </button>
  );
}

export function DraftTop({ tab, draft }: { tab: Shelf; draft: Collection }) {
  const { session, state } = useEditor();
  const { collections, was, set } = useShelf(tab);
  const [busy, setBusy] = useState(false);
  const input = useRef<HTMLInputElement>(null);
  const saved = collections.find((each) => each.id === draft.id);
  const isNew = !saved;
  // An import into it may have ended meanwhile: that stays in it.
  const since = saved?.items.filter((id) => !was.includes(id) && !draft.items.includes(id)) ?? [];
  const items = [...draft.items, ...since].filter(isThere(state, tab));
  const name = draft.name.trim();
  useEffect(() => input.current?.focus(), []);
  return (
    <form
      className="ed-draft"
      aria-label={isNew ? 'New collection' : 'Change this collection'}
      onSubmit={(event) => {
        event.preventDefault();
        if (busy) return;
        if (!name) {
          input.current?.focus();
          return;
        }
        setBusy(true);
        void session.saveCollection({ ...draft, name, items }).then((done) => {
          setBusy(false);
          if (done) set({ draft: null, open: draft.id });
        });
      }}
    >
      <label className="ed-field">
        {isNew ? 'New collection' : 'Name of this collection'}
        <input
          ref={input}
          className="n-input"
          value={draft.name}
          maxLength={COLLECTION_NAME_MAX}
          placeholder={`For example ${WORDS[tab].example}`}
          onChange={(event) => set({ draft: { ...draft, name: event.target.value } })}
        />
      </label>
      <p className="n-hint">
        {WORDS[tab].pick}{' '}
        <b className="num" role="status">
          {items.length} chosen
        </b>
      </p>
      <div className="ed-row">
        <button type="submit" className="n-btn n-btn-sm n-btn-go" disabled={!name || busy}>
          Done
        </button>
        <button type="button" className="n-btn n-btn-sm" onClick={() => set({ draft: null })}>
          Cancel
        </button>
      </div>
    </form>
  );
}

/** Which collection is showing. */
export function Chips({ tab, count }: { tab: Shelf; count: number }) {
  const { state } = useEditor();
  const { collections, showing, set } = useShelf(tab);
  if (!collections.length) return null;
  const chips = [
    { id: null, name: 'All', count },
    ...collections.map(({ id, name, items }) => ({
      id,
      name,
      count: items.filter(isThere(state, tab)).length,
    })),
  ];
  return (
    <div className="ed-chips" role="group" aria-label="Collections">
      {chips.map((chip) => (
        <button
          key={chip.id ?? 'all'}
          type="button"
          className="n-pick"
          aria-pressed={chip.id === (showing?.id ?? null)}
          onClick={() => set({ open: chip.id })}
        >
          <span className="cut">{chip.name}</span>
          <small className="num">{chip.count}</small>
        </button>
      ))}
    </div>
  );
}

/** The name of the collection that is showing, and what can be done with it. */
export function Showing({ tab, collection }: { tab: Shelf; collection: Collection }) {
  const { session } = useEditor();
  const { set } = useShelf(tab);
  const [asking, setAsking] = useState(false);
  return (
    <div className="ed-showing">
      <h3 className="cut" title={collection.name}>
        {collection.name}
      </h3>
      <Pop
        label={`More for the collection ${collection.name}`}
        className="n-btn n-btn-ghost n-btn-sm n-btn-icon"
        title="More"
        button={
          <>
            <EllipsisVertical aria-hidden className="i" size={17} />
            <span className="sr">More for the collection {collection.name}</span>
          </>
        }
      >
        {(close) => {
          const then = (act: () => void) => () => {
            close();
            act();
          };
          return (
            <div className="ed-menu">
              <button
                type="button"
                onClick={then(() => set({ draft: { ...collection }, was: collection.items }))}
              >
                <Pencil aria-hidden className="i" size={16} />
                Rename or change what’s in it
              </button>
              <button type="button" onClick={then(() => setAsking(true))}>
                <Trash2 aria-hidden className="i" size={16} />
                Delete collection
              </button>
            </div>
          );
        }}
      </Pop>
      {asking && (
        <Confirm
          title="Delete this collection?"
          yes="Delete"
          onYes={() => {
            setAsking(false);
            void session.deleteCollection(collection.id);
          }}
          onNo={() => setAsking(false)}
        >
          <p>
            Only the collection “{collection.name}” goes away. Everything in it stays under All, and
            in your videos.
          </p>
        </Confirm>
      )}
    </div>
  );
}

/** What is in the tab, or in the collection that is showing. While one is made: everything, to choose from. */
export function ShelfContent({ tab }: { tab: FileShelf }) {
  const { session, state } = useEditor();
  const { showing, draft, shapes, set } = useShelf(tab);
  useEffect(() => () => session.hear(null), [session]);
  const all = [...state.assets.values()].filter((asset) => asset.kind === SHELF_KIND[tab]);
  const items =
    showing && !draft
      ? showing.items.flatMap((id) => all.find((asset) => asset.id === id) ?? [])
      : all;
  // Nothing plays on without its Stop button.
  const { hearing } = state;
  const lost = hearing !== null && !items.some((asset) => asset.id === hearing);
  useEffect(() => {
    if (lost) session.hear(null);
  }, [session, lost]);
  const picking = draft && {
    has: (id: string) => draft.items.includes(id),
    toggle: (id: string) =>
      set({
        draft: {
          ...draft,
          items: draft.items.includes(id)
            ? draft.items.filter((each) => each !== id)
            : [...draft.items, id],
        },
      }),
  };
  // Pictures from before it was kept whether they move.
  const { assets, local } = state;
  useEffect(() => {
    if (tab === 'elements') void session.sortPictures();
  }, [session, tab, assets, local]);
  if (tab === 'elements' && shapes && !draft) {
    return (
      <>
        <SelectedElement />
        <Figures />
      </>
    );
  }
  return (
    <>
      {tab === 'elements' && <SelectedElement />}
      {!draft && <Chips tab={tab} count={all.length} />}
      {!draft && showing && <Showing tab={tab} collection={showing} />}
      {!all.length && <p className="n-hint">{WORDS[tab].none}</p>}
      {all.length > 0 && !items.length && (
        <p className="n-hint">
          Nothing in here yet. Press Import to add something new, or the three dots to choose from
          what you have.
        </p>
      )}
      {items.length > 0 && tab === 'elements' && (
        <>
          <Tiles
            title="Static"
            // In a collection, only what is in it.
            none={showing && !draft ? null : 'PNG, JPG and other pictures that stand still.'}
            items={items.filter((asset) => !asset.meta.moves)}
            picking={picking}
          />
          <Tiles
            title="Animated"
            none={showing && !draft ? null : 'GIFs and other pictures that move.'}
            items={items.filter((asset) => asset.meta.moves)}
            picking={picking}
          />
        </>
      )}
      {items.length > 0 && tab === 'audios' && (
        <ul className="ed-list ed-files ed-sounds">
          {items.map((asset) => (
            <SoundRow key={asset.id} asset={asset} picking={picking} />
          ))}
        </ul>
      )}
    </>
  );
}

/** One of the two kinds of elements. `none`: what belongs here, for when there is nothing. */
function Tiles({
  title,
  none,
  items,
  picking,
}: {
  title: string;
  none: string | null;
  items: readonly Asset[];
  picking: ItemProps['picking'];
}) {
  if (!items.length && !none) return null;
  return (
    <section className="ed-sec">
      <h3>
        {title} <small className="num">{items.length}</small>
      </h3>
      {items.length ? (
        <ul className="ed-tiles">
          {items.map((asset) => (
            <Tile key={asset.id} asset={asset} picking={picking} />
          ))}
        </ul>
      ) : (
        <p className="n-hint">{none}</p>
      )}
    </section>
  );
}

interface ItemProps {
  asset: Asset;
  /** While a collection is made: a click chooses it instead. */
  picking: { has: (id: string) => boolean; toggle: (id: string) => void } | null;
}

/** A sticker: a click puts it in the video, or drag it where it should go. */
function Tile({ asset, picking }: ItemProps) {
  const { session } = useEditor();
  const [naming, setNaming] = useState(false);
  const [play, setPlay] = useState(false);
  const { id, name } = asset;
  const on = picking?.has(id) ?? false;
  return (
    <li
      {...(picking || naming ? {} : dragOut(id))}
      onPointerEnter={() => setPlay(true)}
      onPointerLeave={() => setPlay(false)}
      onFocus={(event) => event.target.matches('.ed-tile:focus-visible') && setPlay(true)}
      onBlur={() => setPlay(false)}
    >
      <button
        type="button"
        className="ed-tile"
        aria-pressed={picking ? on : undefined}
        aria-label={picking ? name : `Add ${name} to the video`}
        title={picking ? name : 'Click to add it, or drag it onto the video'}
        onClick={() => (picking ? picking.toggle(id) : session.add(id))}
      >
        {asset.meta.moves ? <MovingThumb asset={asset} play={play} /> : <Thumb asset={asset} />}
        {on && (
          <span className="ed-tick">
            <Check aria-hidden className="i" size={14} />
          </span>
        )}
      </button>
      {!picking && <FileMenu asset={asset} onRename={() => setNaming(true)} />}
      <FileName asset={asset} naming={naming && !picking} onNamed={() => setNaming(false)} />
      {!picking && <Status asset={asset} />}
    </li>
  );
}

/** A sound: listen to it first, then add it. */
function SoundRow({ asset, picking }: ItemProps) {
  const { session, state } = useEditor();
  const [naming, setNaming] = useState(false);
  const { id, name } = asset;
  const { duration } = asset.meta;
  const on = picking?.has(id) ?? false;
  const hearing = state.hearing === id;
  const label = hearing ? `Stop ${name}` : `Listen to ${name}`;
  return (
    <li data-on={on || hearing ? '' : undefined} {...(picking || naming ? {} : dragOut(id))}>
      <button
        type="button"
        className="n-btn n-btn-sm n-btn-icon ed-hear"
        aria-label={label}
        title={hearing ? 'Stop' : 'Listen'}
        disabled={session.needsFile(asset)}
        onClick={() => session.hear(id)}
      >
        {hearing ? (
          <Square aria-hidden className="i" size={14} fill="currentColor" />
        ) : (
          <Play aria-hidden className="i" size={15} fill="currentColor" />
        )}
      </button>
      <span className="ed-about">
        <FileName asset={asset} naming={naming && !picking} onNamed={() => setNaming(false)} />
        <small className="num">{clock(duration * TICKS, duration < 10)}</small>
        {!picking && <Status asset={asset} />}
      </span>
      {picking ? (
        <button
          type="button"
          className="ed-check"
          aria-pressed={on}
          aria-label={name}
          onClick={() => picking.toggle(id)}
        >
          {on && <Check aria-hidden className="i" size={15} />}
        </button>
      ) : (
        <>
          <button
            type="button"
            className="n-btn n-btn-ghost n-btn-sm n-btn-icon"
            title="Add it at the playhead"
            aria-label={`Add ${name} to the timeline`}
            onClick={() => session.add(id)}
          >
            <Plus aria-hidden className="i" size={17} />
          </button>
          <FileMenu asset={asset} onRename={() => setNaming(true)} />
        </>
      )}
    </li>
  );
}
