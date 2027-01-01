import { prisma, type Prisma } from '@refx/database';
import { z } from 'zod';
import { ensureGuildRow } from '../../guild-row';
import {
  ASSET_NAME_MAX,
  CHUNK_BYTES,
  COLLECTION_ITEMS_MAX,
  COLLECTION_NAME_MAX,
  COLLECTIONS_MAX,
  docSchema,
  everyClip,
  idSchema,
  isComplete,
  metaSchema,
  newId,
  PART_SECONDS,
  PROJECT_NAME_MAX,
  LAYOUT_NAME_MAX,
  LAYOUTS_MAX,
  layoutSchema,
  SHELF_KIND,
  SHAPES,
  SHELVES,
  WHOLE,
  WHOLE_MAX_BYTES,
  type Asset,
  type Collection,
  type Doc,
  type Kind,
  type Layout,
  type Library,
  type Meta,
  type Project,
  type ProjectRow,
  type SavedLayout,
  type Shelf,
  type Stored,
  type VodLink,
} from '../model';
import { SNIFF_BYTES, sniffMedia } from '../sniff';
import { EditorError, notFound } from './access';
import { assertDiskSpace, maxBytes, readStart, removeFile, strays, writeAt } from './disk';

/** The editor's projects and files in the database. Everything is asked for by server too. */

export const text = (max: number) =>
  z
    .string()
    // Line breaks and other control characters have no place in a name.
    .transform((s) =>
      s
        .replace(/\p{Cc}+/gu, ' ')
        .trim()
        .slice(0, max),
    )
    .refine((s) => s.length > 0);

export function parse<T>(schema: z.ZodType<T, z.ZodTypeDef, unknown>, value: unknown): T {
  const result = schema.safeParse(value);
  if (!result.success) throw new EditorError(400, 'That couldn’t be read.');
  return result.data;
}

type FileRow = Prisma.EditorFileGetPayload<object>;
type AssetRow = Prisma.EditorAssetGetPayload<{ include: { files: true } }>;

const asStored = (row: FileRow): Stored => ({
  id: row.id,
  cell: row.cell,
  from: row.from,
  size: Number(row.size),
  received: Number(row.received),
});

export const asAsset = (row: AssetRow): Asset => ({
  id: row.id,
  kind: row.kind as Kind,
  name: row.name,
  size: Number(row.size),
  meta: row.meta as Meta,
  stored: row.stored as Asset['stored'],
  files: row.files.map(asStored).sort((a, b) => a.cell - b.cell),
  vod: row.vodId
    ? {
        id: row.vodId,
        title: row.vodTitle ?? '',
        at: (row.vodAt ?? row.createdAt).toISOString(),
        from: row.vodFrom,
      }
    : null,
});

const asProject = (row: Prisma.EditorProjectGetPayload<object>): Project => ({
  id: row.id,
  name: row.name,
  rev: row.rev,
  doc: row.doc as unknown as Doc,
  updatedAt: row.updatedAt.toISOString(),
});

const cardSelect = { select: { pictureAt: true, exportedAt: true } } as const;
const asRow = (row: {
  id: string;
  guildId: string;
  name: string;
  updatedAt: Date;
  card: { pictureAt: Date | null; exportedAt: Date | null } | null;
}): ProjectRow => ({
  id: row.id,
  name: row.name,
  updatedAt: row.updatedAt.toISOString(),
  exportedAt: row.card?.exportedAt?.toISOString() ?? null,
  // A new picture has a new address, so the browser can keep each for good.
  picture: row.card?.pictureAt
    ? `/api/servers/${row.guildId}/editor/projects/${row.id}/picture?v=${row.card.pictureAt.getTime()}`
    : null,
});

/** What the files take, counting ones still on their way at their full size. */
async function usedBytes(db: Prisma.TransactionClient = prisma): Promise<number> {
  const sum = await db.editorFile.aggregate({ _sum: { size: true } });
  return Number(sum._sum.size ?? 0);
}

export async function library(guildId: string): Promise<Omit<Library, 'imports'>> {
  void sweep();
  const [projects, assets, collections, layouts, used, edited] = await Promise.all([
    prisma.editorProject.findMany({
      where: { guildId },
      select: { id: true, guildId: true, name: true, updatedAt: true, card: cardSelect },
      orderBy: { updatedAt: 'desc' },
      take: 500,
    }),
    prisma.editorAsset.findMany({
      where: { guildId },
      include: { files: true },
      orderBy: { createdAt: 'desc' },
      take: 2000,
    }),
    prisma.editorCollection.findMany({ where: { guildId }, orderBy: { createdAt: 'asc' } }),
    prisma.editorLayout.findMany({ where: { guildId }, orderBy: { createdAt: 'asc' } }),
    usedBytes(),
    prisma.editorAsset.findMany({
      where: { guildId, vodId: { not: null }, uses: { some: {} } },
      select: { vodId: true },
      distinct: ['vodId'],
    }),
  ]);
  return {
    projects: projects.map(asRow),
    assets: assets.map(asAsset),
    collections: collections.map(asCollection),
    layouts: layouts.map(asLayout),
    edited: edited.flatMap((row) => row.vodId ?? []),
    used,
    limit: maxBytes(),
  };
}

let swept = 0;
/** Now and then: removes files on the disk that no row knows, left by a crash halfway a delete. */
async function sweep(): Promise<void> {
  if (Date.now() - swept < 6 * 60 * 60_000) return;
  swept = Date.now();
  try {
    const left = await strays(async (ids) => {
      const rows = await prisma.editorFile.findMany({
        where: { id: { in: ids } },
        select: { id: true },
      });
      return new Set(rows.map((row) => row.id));
    });
    await Promise.all(left.map(removeFile));
  } catch {
    // Housekeeping only.
  }
}

// ── Projects ────────────────────────────────────────────────────────────────

// The browser picks the id, so asking again after a lost answer can't make a second one.
const createSchema = z
  .object({
    id: idSchema,
    name: text(PROJECT_NAME_MAX),
    doc: docSchema,
    /** The project it is a copy of. */
    from: idSchema.optional(),
  })
  .strict();
const saveSchema = z
  .object({
    rev: z.number().int().positive(),
    name: text(PROJECT_NAME_MAX).optional(),
    doc: docSchema.optional(),
  })
  .strict();

/** Notes which files the project uses. Ones deleted in the meantime are left out. */
async function noteUses(
  db: Prisma.TransactionClient,
  guildId: string,
  projectId: string,
  doc: Doc,
): Promise<void> {
  const wanted = [...new Set(everyClip(doc).map((clip) => clip.asset))];
  const there = await db.editorAsset.findMany({
    where: { guildId, id: { in: wanted } },
    select: { id: true },
  });
  const ids = there.map((row) => row.id);
  await db.editorProjectAsset.deleteMany({ where: { projectId, assetId: { notIn: ids } } });
  await db.editorProjectAsset.createMany({
    data: ids.map((assetId) => ({ projectId, assetId })),
    skipDuplicates: true,
  });
}

export async function createProject(
  guildId: string,
  userId: string,
  body: unknown,
): Promise<Project> {
  const { id, name, doc, from } = parse(createSchema, body);
  await ensureGuildRow(guildId);
  const had = await prisma.editorProject.findUnique({ where: { id } });
  if (had?.guildId === guildId) return asProject(had);
  return prisma.$transaction(async (db) => {
    const row = await db.editorProject.create({
      data: { id, guildId, name, doc, createdBy: userId },
    });
    await noteUses(db, guildId, row.id, doc);
    const card =
      from &&
      (await db.editorProjectCard.findFirst({
        where: { projectId: from, project: { guildId } },
        select: { picture: true, pictureAt: true },
      }));
    if (card) await db.editorProjectCard.create({ data: { ...card, projectId: row.id } });
    return asProject(row);
  });
}

async function setCard(
  guildId: string,
  projectId: string,
  data: { picture: Uint8Array<ArrayBuffer>; pictureAt: Date } | { exportedAt: Date },
): Promise<ProjectRow> {
  const where = { id: projectId, guildId };
  if (!(await prisma.editorProject.count({ where }))) {
    throw notFound('That project isn’t here any more.');
  }
  await prisma.editorProjectCard.upsert({
    where: { projectId },
    create: { projectId, ...data },
    update: data,
  });
  const row = await prisma.editorProject.findFirst({ where, include: { card: cardSelect } });
  if (!row) throw notFound('That project isn’t here any more.');
  return asRow(row);
}

export const noteExported = (guildId: string, id: string): Promise<ProjectRow> =>
  setCard(guildId, id, { exportedAt: new Date() });

/** Keeps a small picture of the project, for the list. */
export async function setPicture(
  guildId: string,
  id: string,
  picture: Uint8Array<ArrayBuffer>,
): Promise<ProjectRow> {
  if (sniffMedia(picture)?.type !== 'image/jpeg') {
    throw new EditorError(415, 'That isn’t a picture the editor can use.');
  }
  return setCard(guildId, id, { picture, pictureAt: new Date() });
}

export async function getPicture(guildId: string, id: string): Promise<Uint8Array<ArrayBuffer>> {
  const card = await prisma.editorProjectCard.findFirst({
    where: { projectId: id, project: { guildId } },
    select: { picture: true },
  });
  if (!card?.picture) throw notFound();
  return card.picture;
}

export async function getProject(guildId: string, id: string): Promise<Project> {
  const row = await prisma.editorProject.findFirst({ where: { id, guildId } });
  if (!row) throw notFound('That project isn’t here any more.');
  return asProject(row);
}

/** Saves over the version it was made from; a newer one is never overwritten. */
export async function saveProject(guildId: string, id: string, body: unknown): Promise<Project> {
  const { rev, name, doc } = parse(saveSchema, body);
  return prisma.$transaction(async (db) => {
    const { count } = await db.editorProject.updateMany({
      where: { id, guildId, rev },
      data: { rev: rev + 1, ...(name ? { name } : {}), ...(doc ? { doc } : {}) },
    });
    const row = await db.editorProject.findFirst({ where: { id, guildId } });
    if (!row) throw notFound('That project isn’t here any more.');
    if (count === 0) {
      throw new EditorError(409, 'This project was changed somewhere else.', {
        project: asProject(row),
      });
    }
    if (doc) await noteUses(db, guildId, id, doc);
    return asProject(row);
  });
}

export async function deleteProject(guildId: string, id: string): Promise<void> {
  await prisma.editorProject.deleteMany({ where: { id, guildId } });
}

// ── Files ───────────────────────────────────────────────────────────────────

const size = z
  .number()
  .int()
  .positive()
  .max(2 ** 43);
const assetSchema = z
  .object({
    id: idSchema,
    kind: z.enum(['video', 'audio', 'image']),
    name: text(ASSET_NAME_MAX),
    size,
    meta: metaSchema,
  })
  .strict();
const partSchema = z
  .object({
    cell: z
      .number()
      .int()
      .min(0)
      .max((24 * 60 * 60) / PART_SECONDS),
    // A hair before 0 for sound that starts with a run-up.
    from: z
      .number()
      .min(-1)
      .max(24 * 60 * 60),
    size: size.max(WHOLE_MAX_BYTES),
  })
  .strict();

const readable = (bytes: number) => `${(bytes / 1024 ** 3).toFixed(1)} GB`;

const vodSchema = z
  .object({
    vod: z
      .object({
        id: z.string().regex(/^\d{1,20}$/),
        title: text(300),
        at: z.string().datetime(),
        from: z.null(),
      })
      .strict(),
  })
  .strict();

const renameSchema = z.object({ name: text(ASSET_NAME_MAX) }).strict();

/** Gives a file another name, or notes that it is the recording of a past stream. */
export async function changeAsset(guildId: string, id: string, body: unknown): Promise<Asset> {
  const change = parse(z.union([vodSchema, renameSchema]), body);
  const { name, meta } = asAsset(await assetOf(guildId, id));
  await prisma.editorAsset.updateMany({
    where: { id, guildId },
    data:
      'vod' in change
        ? vodData(change.vod)
        : { ...change, meta: { ...meta, file: meta.file ?? name } },
  });
  return asAsset(await assetOf(guildId, id));
}

export const vodData = (vod: VodLink) => ({
  vodId: vod.id,
  vodTitle: vod.title,
  vodAt: new Date(vod.at),
  vodFrom: vod.from,
});

/** Refuses when there is no room for this much more. */
export async function assertRoom(bytes: number, db?: Prisma.TransactionClient): Promise<void> {
  const used = await usedBytes(db);
  if (used + bytes > maxBytes()) {
    throw new EditorError(
      507,
      `There is no room for this file: ${readable(used)} of ${readable(maxBytes())} is in use. Delete files you no longer need and try again.`,
    );
  }
}

/**
 * Makes room for a file. One at a time, so two together can't both take the
 * last of it. `there`: it is on the disk already.
 */
export async function reserve(
  bytes: number,
  make: (db: Prisma.TransactionClient) => Promise<AssetRow>,
  there = false,
): Promise<Asset> {
  await assertDiskSpace(there ? 0 : bytes);
  return prisma.$transaction(async (db) => {
    await db.$executeRaw`SELECT pg_advisory_xact_lock(hashtext('editor-files'))`;
    await assertRoom(bytes, db);
    return asAsset(await make(db));
  });
}

export async function createAsset(guildId: string, userId: string, body: unknown): Promise<Asset> {
  const { meta, ...data } = parse(assetSchema, body);
  await ensureGuildRow(guildId);
  const had = await prisma.editorAsset.findFirst({
    where: { id: data.id, guildId },
    include: { files: true },
  });
  if (had) return asAsset(had);
  const whole = data.size <= WHOLE_MAX_BYTES;
  if (!whole && data.kind !== 'video') {
    throw new EditorError(413, 'Sounds and pictures can be up to 1 GB.');
  }
  return reserve(whole ? data.size : 0, (db) =>
    db.editorAsset.create({
      data: {
        ...data,
        guildId,
        meta,
        stored: whole ? 'whole' : 'parts',
        createdBy: userId,
        ...(whole ? { files: { create: { id: newId(), cell: WHOLE, size: data.size } } } : {}),
      },
      include: { files: true },
    }),
  );
}

async function assetOf(guildId: string, id: string): Promise<AssetRow> {
  const row = await prisma.editorAsset.findFirst({
    where: { id, guildId },
    include: { files: true },
  });
  if (!row) throw notFound('That file isn’t here any more.');
  return row;
}

/** Announces a piece of a big recording. One that is already there, or on its way, stays. */
export async function addPart(guildId: string, id: string, body: unknown): Promise<Asset> {
  const part = parse(partSchema, body);
  const asset = await assetOf(guildId, id);
  if (asset.stored !== 'parts') throw new EditorError(400, 'That file is saved whole.');
  const had = asset.files.find((file) => file.cell === part.cell);
  if (had && (isComplete(asStored(had)) || Number(had.size) === part.size)) return asAsset(asset);
  if (had) {
    // Cut again, and it came out different: the half that arrived is no use.
    await prisma.editorFile.deleteMany({ where: { id: had.id } });
    await removeFile(had.id);
  }
  return reserve(part.size, async (db) => {
    await db.editorFile.createMany({
      data: [{ ...part, id: newId(), assetId: id }],
      skipDuplicates: true,
    });
    return db.editorAsset.findUniqueOrThrow({ where: { id }, include: { files: true } });
  });
}

const outOfCollections = (guildId: string, id: string) =>
  prisma.$executeRaw`UPDATE "EditorCollection" SET "items" = array_remove("items", ${id}) WHERE "guildId" = ${guildId} AND ${id} = ANY("items")`;

/** Deletes a file. When projects use it, only with `sure`; else the answer names them. */
export async function deleteAsset(guildId: string, id: string, sure: boolean): Promise<void> {
  const asset = await assetOf(guildId, id);
  if (!sure) {
    const uses = await prisma.editorProjectAsset.findMany({
      where: { assetId: id },
      select: { project: { select: { id: true, name: true } } },
    });
    if (uses.length) {
      throw new EditorError(409, 'A project uses this file.', {
        projects: uses.map((use) => use.project),
      });
    }
  }
  await prisma.$transaction([
    prisma.editorAsset.deleteMany({ where: { id, guildId } }),
    outOfCollections(guildId, id),
  ]);
  await Promise.all(asset.files.map((file) => removeFile(file.id)));
}

// ── Collections ─────────────────────────────────────────────────────────────

const collectionFields = {
  name: text(COLLECTION_NAME_MAX),
  items: z
    .array(idSchema)
    .max(COLLECTION_ITEMS_MAX)
    .transform((ids) => [...new Set(ids)]),
};
const newCollectionSchema = z
  .object({ id: idSchema, tab: z.enum(SHELVES), ...collectionFields })
  .strict();
const collectionSchema = z.object(collectionFields).strict();

const asCollection = (row: {
  id: string;
  tab: string;
  name: string;
  items: string[];
}): Collection => ({ id: row.id, tab: row.tab as Shelf, name: row.name, items: row.items });

/** Only what is there, and belongs in that tab. In the order it was chosen. */
async function itemsThere(guildId: string, tab: Shelf, ids: string[]): Promise<string[]> {
  const where = { guildId, id: { in: ids } };
  const there =
    tab === 'layout'
      ? await prisma.editorLayout.findMany({ where, select: { id: true } })
      : await prisma.editorAsset.findMany({
          where: { ...where, kind: SHELF_KIND[tab] },
          select: { id: true },
        });
  const known = new Set(there.map((row) => row.id));
  return ids.filter((id) => known.has(id));
}

/** Makes a collection. The same id again is the same one. */
export async function createCollection(
  guildId: string,
  userId: string,
  body: unknown,
): Promise<Collection> {
  const { id, tab, name, items } = parse(newCollectionSchema, body);
  await ensureGuildRow(guildId);
  const had = await prisma.editorCollection.findFirst({ where: { id, guildId } });
  // The answer got lost the first time, and it may have changed since.
  if (had) return saveCollection(guildId, id, { name, items });
  if ((await prisma.editorCollection.count({ where: { guildId } })) >= COLLECTIONS_MAX) {
    throw new EditorError(409, `There can be ${COLLECTIONS_MAX} collections at most.`);
  }
  return asCollection(
    await prisma.editorCollection.create({
      data: {
        ...{ id, guildId, tab, name, createdBy: userId },
        items: await itemsThere(guildId, tab, items),
      },
    }),
  );
}

export async function saveCollection(
  guildId: string,
  id: string,
  body: unknown,
): Promise<Collection> {
  const { name, items } = parse(collectionSchema, body);
  const row = await prisma.editorCollection.findFirst({ where: { id, guildId } });
  if (!row) throw notFound('That collection isn’t here any more.');
  return asCollection(
    await prisma.editorCollection.update({
      where: { id },
      data: { name, items: await itemsThere(guildId, row.tab as Shelf, items) },
    }),
  );
}

/** What is in it stays. */
export async function deleteCollection(guildId: string, id: string): Promise<void> {
  await prisma.editorCollection.deleteMany({ where: { id, guildId } });
}

// ── Layouts ─────────────────────────────────────────────────────────────────

const savedLayoutSchema = z
  .object({ name: text(LAYOUT_NAME_MAX), shape: z.enum(SHAPES), layout: layoutSchema })
  .strict()
  .refine(({ shape, layout }) => (shape === 'picture') === (layout.size !== undefined));
const mainSchema = z.object({ main: z.boolean() }).strict();

const asLayout = (row: Prisma.EditorLayoutGetPayload<object>): SavedLayout => ({
  id: row.id,
  name: row.name,
  shape: row.shape as SavedLayout['shape'],
  layout: row.layout as unknown as Layout,
  main: row.main,
});

const layoutGone = () => notFound('That layout isn’t here any more.');

/** Makes a layout, or changes the one with this id. */
export async function saveLayout(
  guildId: string,
  userId: string,
  rawId: string,
  body: unknown,
): Promise<SavedLayout> {
  const id = parse(idSchema, rawId);
  const data = parse(savedLayoutSchema, body);
  await ensureGuildRow(guildId);
  const { count } = await prisma.editorLayout.updateMany({ where: { id, guildId }, data });
  if (!count) {
    if ((await prisma.editorLayout.count({ where: { guildId } })) >= LAYOUTS_MAX) {
      throw new EditorError(409, `There can be ${LAYOUTS_MAX} layouts at most.`);
    }
    await prisma.editorLayout.createMany({
      data: [{ ...data, id, guildId, createdBy: userId }],
      skipDuplicates: true,
    });
  }
  const row = await prisma.editorLayout.findFirst({ where: { id, guildId } });
  if (!row) throw layoutGone();
  return asLayout(row);
}

/** Whether new projects start with it. Then no other one does. */
export async function setMainLayout(
  guildId: string,
  id: string,
  body: unknown,
): Promise<SavedLayout> {
  const { main } = parse(mainSchema, body);
  return prisma.$transaction(async (db) => {
    // Locked in one order, so two of them at once can't both stay on.
    await db.$queryRaw`SELECT "id" FROM "EditorLayout" WHERE "guildId" = ${guildId} ORDER BY "id" FOR UPDATE`;
    if (!(await db.editorLayout.count({ where: { id, guildId } }))) throw layoutGone();
    if (main) {
      await db.editorLayout.updateMany({ where: { guildId, main: true }, data: { main: false } });
    }
    return asLayout(await db.editorLayout.update({ where: { id }, data: { main } }));
  });
}

/** Projects that use it keep it: they have a copy of their own. */
export async function deleteLayout(guildId: string, id: string): Promise<void> {
  await prisma.$transaction([
    prisma.editorLayout.deleteMany({ where: { id, guildId } }),
    outOfCollections(guildId, id),
  ]);
}

// ── Sending files ───────────────────────────────────────────────────────────

export async function fileOf(guildId: string, id: string) {
  const row = await prisma.editorFile.findFirst({
    where: { id, asset: { guildId } },
    include: { asset: { select: { kind: true } } },
  });
  if (!row) throw notFound('That file isn’t here any more.');
  return row;
}

/**
 * Takes the next stretch of a file: `length` bytes from byte `at` on. Only what comes
 * right after what is already here is taken, so an upload can always go on
 * from `received`. The first stretch decides whether it is a kind of file the
 * editor takes at all.
 */
export async function receive(
  guildId: string,
  id: string,
  at: number,
  length: number,
  request: Request,
): Promise<{ received: number }> {
  const file = await fileOf(guildId, id);
  const received = Number(file.received);
  if (at !== received) throw new EditorError(409, 'Out of step.', { received });
  const left = Number(file.size) - received;
  if (left === 0) return { received };
  if (!Number.isInteger(length) || length <= 0 || length > Math.min(left, CHUNK_BYTES)) {
    throw new EditorError(400, 'That piece has the wrong size.');
  }
  if (at === 0 && length < Math.min(SNIFF_BYTES, left)) {
    throw new EditorError(400, 'The first piece is too small.');
  }
  await assertDiskSpace(length);

  const body = (request.body ?? []) as unknown as AsyncIterable<Uint8Array>;
  const got = await writeAt(id, at, body, length);
  if (got !== length) throw new EditorError(400, 'Part of that didn’t arrive.', { received });

  let contentType = file.contentType;
  if (at === 0) {
    const what = sniffMedia(await readStart(id, SNIFF_BYTES));
    if (!what?.kinds.includes(file.asset.kind as Kind)) {
      await prisma.editorAsset.deleteMany({ where: { id: file.assetId, guildId } });
      await removeFile(id);
      throw new EditorError(415, 'That isn’t a kind of file the editor can use.');
    }
    contentType = what.type;
  }
  const { count } = await prisma.editorFile.updateMany({
    where: { id, received: BigInt(at) },
    data: { received: BigInt(at + got), contentType },
  });
  if (count === 0) {
    // Deleted meanwhile, or the same piece came twice.
    const now = await fileOf(guildId, id).catch(async (err: unknown) => {
      await removeFile(id);
      throw err;
    });
    return { received: Number(now.received) };
  }
  return { received: at + got };
}
