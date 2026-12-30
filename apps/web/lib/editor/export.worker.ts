import { ExportProblem, exportVideo, type Exported, type ExportJob } from './export';

/** What the worker tells the page. */
export type ExportNews =
  | { type: 'progress'; done: number }
  | ({ type: 'done' } & Exported)
  | { type: 'failed'; message: string | null; detail: string };

const tell = (news: ExportNews) => (postMessage as (news: ExportNews) => void)(news);

addEventListener('message', ({ data }: MessageEvent<ExportJob>) => {
  let last = 0;
  exportVideo(data, (done) => {
    const now = performance.now();
    if (done > 0 && now - last < 400) return;
    last = now;
    tell({ type: 'progress', done });
  }).then(
    (made) => tell({ type: 'done', ...made }),
    (err: unknown) =>
      tell({
        type: 'failed',
        message: err instanceof ExportProblem ? err.message : null,
        detail: err instanceof Error ? `${err.name}: ${err.message}` : String(err),
      }),
  );
});
