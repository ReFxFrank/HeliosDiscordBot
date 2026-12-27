import { useEffect, useRef, useState } from 'react';

/**
 * Every voice says "Hello!" when its frog is picked. The clips are recorded
 * once with the voices themselves (public/voices, one per voice, all about as
 * loud), so listening asks nothing of the voice engine and costs nothing. A
 * new voice needs a clip of its own: hello.test.ts notices when it's missing.
 */
export const voiceHelloPath = (voice: string): string => `/voices/${voice}.wav`;

/**
 * `hello` lets a voice say it (from its start, cutting off whoever was
 * talking) and `saying` is the voice being heard. Call it from the click
 * itself: browsers only play sound then. A clip that can't play stays quiet.
 */
export function useHello(): { saying: string | null; hello: (voice: string) => void } {
  const [saying, setSaying] = useState<string | null>(null);
  const clips = useRef(new Map<string, HTMLAudioElement>());
  const talking = useRef<HTMLAudioElement | null>(null);
  /** Counts the hellos, so one that was cut off can't end the one after it. */
  const turn = useRef(0);

  useEffect(() => () => talking.current?.pause(), []);

  const hello = (voice: string) => {
    const mine = ++turn.current;
    const over = () => {
      if (turn.current === mine) setSaying(null);
    };
    talking.current?.pause();
    let clip = clips.current.get(voice);
    if (!clip || clip.error) {
      clip = new Audio(voiceHelloPath(voice));
      clips.current.set(voice, clip);
    }
    talking.current = clip;
    clip.currentTime = 0;
    clip.onended = over;
    setSaying(voice);
    clip.play().catch(over);
  };

  return { saying, hello };
}
