import { notFound } from 'next/navigation';
import { verifyOverlayLinkKey } from '@refx/database';
import { parseTtsOverlayOptions } from '../../../../lib/twitch-tts';
import { TtsPlayer } from './player';

export const dynamic = 'force-dynamic';

export const metadata = { title: 'Text to speech', robots: { index: false } };

/**
 * The OBS browser source that reads text to speech messages aloud, e.g.
 * /overlay/tts/<key>?size=32&color=ffffff&position=bottom&align=center (caption=0 hides the text).
 */
export default async function TtsOverlayPage({
  params,
  searchParams,
}: {
  params: Promise<{ key: string }>;
  searchParams: Promise<Record<string, string | string[] | undefined>>;
}) {
  const { key } = await params;
  if (!(await verifyOverlayLinkKey(key, 'tts'))) notFound();
  const search = await searchParams;
  const options = parseTtsOverlayOptions(search);
  return (
    <>
      {/* OBS shows the page's background; keep it see-through. */}
      <style>{'html,body{background:transparent!important;background-image:none!important}'}</style>
      <TtsPlayer apiKey={key} {...options} ownColour={Boolean(search.color)} />
    </>
  );
}
