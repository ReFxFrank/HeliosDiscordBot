import type { Metadata } from 'next';
import { notFound } from 'next/navigation';
import { frogOverlaySettings } from '@refx/shared';
import { FrogOverlay } from '../../../components/twitch/frogs/overlay';
import { FrogBoxFrame, FrogBoxPreview, type FrameQuery } from './preview';

/**
 * DEV ONLY: the frog blind box as it will look on stream (docs/plans/FROG-BLIND-BOX.md,
 * gate 2), with made-up viewers and no OBS, database or Redis. The same gate
 * as /dev-preview.
 *
 * ?shot=box|collection|show fills the window with one scene, as the 1920×1080
 * OBS source does. Add &at=4500 to freeze it that many ms in, &frog=18,
 * &kind=new|copy|shiny, &quick=1, &viewer=Name, &bg=dark|light|busy|clear, and
 * &position=left|center|right with &size=50 to 100 (else large in the middle).
 *
 * ?shot=overlay is the overlay's own player with a key that opens nothing, for
 * a test that answers /api/frog-box/preview itself.
 */
export const dynamic = 'force-dynamic';
export const metadata: Metadata = { title: 'Frog box preview', robots: { index: false } };

export default async function FrogBoxPreviewPage({
  searchParams,
}: {
  searchParams: Promise<Record<string, string | string[] | undefined>>;
}) {
  if (process.env.DASHBOARD_PREVIEW !== '1' || process.env.NODE_ENV === 'production') notFound();
  const query = await searchParams;
  const text = (key: string) => (typeof query[key] === 'string' ? query[key] : undefined);
  const shot = text('shot');
  if (shot === 'overlay') return <FrogOverlay apiKey="preview" />;
  if (shot === 'box' || shot === 'collection' || shot === 'show') {
    const at = Number(text('at'));
    const frame: FrameQuery = {
      shot,
      frog: Number(text('frog')) || 1,
      kind: text('kind') === 'shiny' ? 'shiny' : text('kind') === 'copy' ? 'copy' : 'new',
      quick: text('quick') === '1',
      at: text('at') && Number.isFinite(at) ? at : null,
      bg: text('bg') ?? 'dark',
      place: frogOverlaySettings({
        position: text('position') ?? 'center',
        size: Number(text('size') ?? 100),
      }),
      viewer: (text('viewer') ?? 'LilyPadLuna').slice(0, 25),
    };
    return <FrogBoxFrame {...frame} />;
  }
  return <FrogBoxPreview />;
}
