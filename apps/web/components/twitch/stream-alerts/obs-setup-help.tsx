import { STREAM_ALERTS_SOURCE_SIZE } from '@refx/shared';

/** How to add the Stream Alerts overlay to OBS or Streamlabs, step by step. */
export function ObsSetupHelp() {
  const { width, height } = STREAM_ALERTS_SOURCE_SIZE;
  return (
    <>
      <ol className="steps">
        <li>
          Add a <b>Browser Source</b> and paste the link above into its URL box.
        </li>
        <li>
          Set the width to {width} and the height to {height}. Any 16:9 size works; alerts keep
          their places.
        </li>
        <li>
          Tick <b>Control audio via OBS</b> so the sounds and party music show in your audio mixer.
        </li>
        <li>
          To hear them yourself too: in the audio mixer, click the three dots on the source, open{' '}
          <b>Advanced Audio Properties</b> and set its Audio Monitoring to <b>Monitor and Output</b>
          .
        </li>
        <li>
          Untick <b>Shutdown source when not visible</b>, so alerts that arrive while you’re on
          another scene still wait their turn.
        </li>
        <li>
          Put it on top of every scene. The easy way: make a scene called “Alerts” with just this
          source, and add that scene to the top of your other scenes.
        </li>
        <li>
          Come back here and add an alert, then click <b>Send test to OBS</b>. For the raid party,
          click <b>Test party on stream</b> on its tab. A test plays what is on this page, saved or
          not, even while alerts are off.
        </li>
      </ol>
      <p className="n-hint">
        In Streamlabs Desktop the source is also called Browser Source, and the audio box is
        “Control audio via OBS”. Keep the link secret: anyone with it can see your alerts.
      </p>
    </>
  );
}
