'use client';

import type { CSSProperties, ReactNode } from 'react';
import type { FrogEventBody, FrogOverlaySettings } from '@refx/shared';
import { frogCardMs, frogPlace } from '../../../lib/frog-box';
import { u } from '../../../lib/stream-alert-motion';
import { BoxScene, CollectionScene, ShowScene } from './scenes';

/** Puts a scene at the side and size she chose. Goes inside a StreamAlertStage. */
export function FrogPlace({
  settings,
  children,
}: {
  settings: Pick<FrogOverlaySettings, 'position' | 'size'>;
  children: ReactNode;
}) {
  const { x, scale } = frogPlace(settings);
  return (
    <div
      style={
        {
          position: 'absolute',
          inset: 0,
          transformOrigin: '50% 100%',
          transform: `translateX(${u(x)}) scale(${scale})`,
          // Or the copies for a Shiny would come out of the screen's edge, cut in half.
          '--fb-hop': settings.position === 'center' ? 1 : 0.4,
        } as CSSProperties
      }
    >
      {children}
    </div>
  );
}

/**
 * One event as it looks on stream. The collection card always plays large in
 * the middle: 24 frogs can't be read any smaller.
 */
export function FrogEventView({
  event,
  quick,
  settings,
}: {
  event: FrogEventBody;
  quick: boolean;
  settings: Pick<FrogOverlaySettings, 'position' | 'size'>;
}) {
  if (event.type === 'collection') {
    return (
      <CollectionScene
        viewer={event.viewer}
        frogs={event.frogs}
        ms={frogCardMs('collection', quick)}
      />
    );
  }
  return (
    <FrogPlace settings={settings}>
      {event.type === 'box' ? (
        <BoxScene result={event} quick={quick} />
      ) : (
        <ShowScene
          viewer={event.viewer}
          frog={event.frog}
          copies={event.copies}
          shinies={event.shinies}
          ms={frogCardMs('show', quick)}
        />
      )}
    </FrogPlace>
  );
}
