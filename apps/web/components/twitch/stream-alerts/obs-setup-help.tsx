import { STREAM_ALERTS_SOURCE_SIZE } from '@refx/shared';

/** How to add the Stream Alerts overlay to OBS or Streamlabs, folded away until asked for. */
export function ObsSetupHelp() {
  const { width, height } = STREAM_ALERTS_SOURCE_SIZE;
  return (
    <details className="group rounded-lg border border-[var(--color-line)] bg-[var(--color-surface-sunken)] px-3 py-2">
      <summary className="cursor-pointer text-sm font-medium text-[var(--color-fg)] select-none">
        How to set it up in OBS or Streamlabs
      </summary>
      <ol className="mt-2 flex list-decimal flex-col gap-1.5 pl-5 text-sm text-[var(--color-fg-secondary)]">
        <li>
          Add a <strong className="font-medium text-[var(--color-fg)]">Browser Source</strong> and
          paste the link above into its URL box.
        </li>
        <li>
          Set the width to {width} and the height to {height}. Any 16:9 size works; alerts keep
          their places.
        </li>
        <li>
          Tick <strong className="font-medium text-[var(--color-fg)]">Control audio via OBS</strong>{' '}
          so the sounds and party music show in your audio mixer.
        </li>
        <li>
          To hear them yourself too: in the audio mixer, click the three dots on the source, open{' '}
          <strong className="font-medium text-[var(--color-fg)]">Advanced Audio Properties</strong>{' '}
          and set its Audio Monitoring to{' '}
          <strong className="font-medium text-[var(--color-fg)]">Monitor and Output</strong>.
        </li>
        <li>
          Untick{' '}
          <strong className="font-medium text-[var(--color-fg)]">
            Shutdown source when not visible
          </strong>
          , so alerts that arrive while you’re on another scene still wait their turn.
        </li>
        <li>
          Put it on top of every scene. The easy way: make a scene called “Alerts” with just this
          source, and add that scene to the top of your other scenes.
        </li>
        <li>
          Come back here and add an alert, then click{' '}
          <strong className="font-medium text-[var(--color-fg)]">Test</strong> on it. For the Raid
          Party, click{' '}
          <strong className="font-medium text-[var(--color-fg)]">Test party on stream</strong> on
          its tab.
        </li>
      </ol>
      <p className="mt-2 text-xs text-[var(--color-fg-muted)]">
        In Streamlabs Desktop the source is also called Browser Source, and the audio box is
        “Control audio via OBS”. Keep the link secret: anyone with it can see your alerts.
      </p>
    </details>
  );
}
