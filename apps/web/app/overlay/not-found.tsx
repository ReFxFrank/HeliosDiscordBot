import type { Metadata } from 'next';

export const metadata: Metadata = { title: 'Overlay not found', robots: { index: false } };

/**
 * An overlay link that no longer works (its key was replaced, or it was copied
 * wrong). This shows inside OBS, maybe on stream, so it stays see-through with
 * one quiet line for the streamer instead of the site's full "not found" page.
 */
export default function OverlayNotFound() {
  return (
    <>
      <style>
        {
          'html,body{background:transparent!important;background-image:none!important;overflow:hidden}'
        }
      </style>
      <p
        style={{
          position: 'fixed',
          left: 16,
          bottom: 16,
          margin: 0,
          maxWidth: 'calc(100vw - 32px)',
          padding: '8px 14px',
          borderRadius: 10,
          background: '#16171a',
          color: '#ededef',
          font: '500 15px/1.4 system-ui, sans-serif',
        }}
      >
        This overlay link no longer works. Copy the new one from the dashboard.
      </p>
    </>
  );
}
