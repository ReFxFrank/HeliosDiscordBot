import { notFound } from 'next/navigation';
import { verifyOverlayLinkKey } from '@refx/database';
import { Bonker } from './bonker';

export const dynamic = 'force-dynamic';

export const metadata = { title: 'Bonk', robots: { index: false } };

/**
 * The OBS browser source for Bonk: sized to the canvas and laid over the
 * VTube Studio capture, it throws viewers' items at the model and makes it
 * flinch through VTube Studio on the streamer's PC. /overlay/bonk/<key>?debug=1
 * adds a status chip and marks where it's aiming.
 */
export default async function BonkOverlayPage({
  params,
  searchParams,
}: {
  params: Promise<{ key: string }>;
  searchParams: Promise<Record<string, string | string[] | undefined>>;
}) {
  const { key } = await params;
  if (!(await verifyOverlayLinkKey(key, 'bonk'))) notFound();
  const raw = (await searchParams).debug;
  const debug = (Array.isArray(raw) ? raw[0] : raw) === '1';
  return (
    <>
      {/* OBS shows the page's background; keep it see-through. */}
      <style>
        {
          'html,body{background:transparent!important;background-image:none!important;overflow:hidden!important}'
        }
      </style>
      <Bonker apiKey={key} debug={debug} />
    </>
  );
}
