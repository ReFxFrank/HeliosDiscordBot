import { headers } from 'next/headers';
import { overlayLinkKey, prisma } from '@refx/database';
import { bonkOverlayKey, parseBonkOverlayStatus } from '@refx/shared';
import { broadcasterConnected, loadTwitchPage } from '../../../../../lib/twitch-page';
import { getRedis } from '../../../../../lib/redis';
import {
  BONK_CALIBRATED_MODELS_ORDER,
  freshBonkOverlayStatus,
} from '../../../../../lib/twitch-bonk';
import { BonkEditor } from '../../../../../components/twitch/bonk-editor';
import type { BonkModelRow } from '../../../../../components/twitch/bonk-live';
import { BonkSetup } from '../../../../../components/twitch/bonk-setup';

export const dynamic = 'force-dynamic';

export default async function TwitchBonkPage({ params }: { params: Promise<{ id: string }> }) {
  const { id } = await params;
  const { config, enabled } = await loadTwitchPage(id);
  const [statusRaw, calibrations, broadcaster] = await Promise.all([
    getRedis()
      .get(bonkOverlayKey(id))
      .catch(() => null),
    prisma.twitchBonkCalibration.findMany({
      where: { guildId: id },
      // The same order as bonkStatus, which the page polls, so the list doesn't jump.
      orderBy: BONK_CALIBRATED_MODELS_ORDER,
      select: { modelId: true, modelName: true, updatedAt: true },
    }),
    broadcasterConnected(config.channel),
  ]);
  const status = freshBonkOverlayStatus(parseBonkOverlayStatus(statusRaw));
  const models: BonkModelRow[] = calibrations.map((row) => ({
    modelId: row.modelId,
    modelName: row.modelName,
    updatedAt: row.updatedAt.toISOString(),
  }));

  const host = (await headers()).get('host') ?? '';
  const base = (process.env.AUTH_URL ?? `https://${host}`).replace(/\/+$/, '');
  const overlayUrl = `${base}/overlay/bonk/${await overlayLinkKey(id, 'bonk')}`;

  return (
    <BonkEditor
      guildId={id}
      config={config}
      broadcasterConnected={broadcaster}
      live={{
        initialStatus: status,
        initialModels: models,
        bonkOn: enabled && config.bonk.enabled,
        moduleEnabled: enabled,
      }}
      setup={<BonkSetup guildId={id} overlayUrl={overlayUrl} vtsPort={config.bonk.vtsPort} />}
    />
  );
}
