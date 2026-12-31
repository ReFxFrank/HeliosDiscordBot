/** Plays one sound from the library by itself, to hear it before it is used. */
export class Listen {
  private audio: HTMLAudioElement | null = null;
  private url: string | null = null;
  private volume = 1;

  constructor(
    /** It ended by itself, or (`bad`) couldn't be played. */
    private readonly onEnd: (bad: boolean) => void,
  ) {}

  /** From the file on this computer, or from an address. */
  start(from: File | string): void {
    this.stop();
    this.url = typeof from === 'string' ? null : URL.createObjectURL(from);
    const audio = new Audio(this.url ?? (from as string));
    this.audio = audio;
    audio.volume = this.volume;
    const end = (bad: boolean) => {
      if (this.audio !== audio) return;
      this.stop();
      this.onEnd(bad);
    };
    audio.addEventListener('ended', () => end(false));
    audio.addEventListener('error', () => end(true));
    // Stopped again before it began isn't a problem.
    audio.play().catch(() => end(true));
  }

  stop(): void {
    const { audio } = this;
    this.audio = null;
    if (audio) {
      audio.pause();
      // Also stops what is still being loaded.
      audio.removeAttribute('src');
      audio.load();
    }
    if (this.url) URL.revokeObjectURL(this.url);
    this.url = null;
  }

  setVolume(volume: number): void {
    this.volume = volume;
    if (this.audio) this.audio.volume = volume;
  }
}
