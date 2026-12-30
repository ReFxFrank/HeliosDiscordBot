import { ALL_FORMATS, FilePathSource, Input } from 'mediabunny';
import type { Meta } from '../model';
import { filePath } from './disk';

/** What the browser finds out about a file it imports, for one the server fetched itself. */
export async function probeVideo(id: string): Promise<Meta | null> {
  const input = new Input({ formats: ALL_FORMATS, source: new FilePathSource(filePath(id)) });
  try {
    const video = await input.getPrimaryVideoTrack();
    if (!video) return null;
    const audio = (await input.getAudioTracks())[0] ?? null;
    const first = await video.getFirstTimestamp();
    // The same rule as in ../media.ts.
    const shift = Math.abs(first) > 0.5 ? -first : 0;
    const duration = (await input.computeDuration(audio ? [video, audio] : [video])) + shift;
    if (!(duration > 0)) return null;
    return {
      duration,
      width: Math.round(video.displayWidth),
      height: Math.round(video.displayHeight),
      sound: audio !== null,
    };
  } catch {
    return null;
  } finally {
    input.dispose();
  }
}
