import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { followConsole } from './use-console';

/** When the page asks for console lines. Every look keeps the game server sending for 15 seconds. */

const tab = {
  hidden: false,
  turned: new Set<() => void>(),
  addEventListener: (_: string, turned: () => void) => void tab.turned.add(turned),
  removeEventListener: (_: string, turned: () => void) => void tab.turned.delete(turned),
};
const turn = (hidden: boolean) => {
  tab.hidden = hidden;
  for (const turned of tab.turned) turned();
};
const ask = vi.fn<(url: string) => Promise<Response>>();
const heard = { answer: vi.fn(), trouble: vi.fn(), shut: vi.fn() };
const seconds = (n: number) => vi.advanceTimersByTimeAsync(n * 1_000);
let stop: () => void;

beforeEach(() => {
  vi.useFakeTimers();
  vi.clearAllMocks();
  tab.hidden = false;
  tab.turned.clear();
  vi.stubGlobal('document', tab);
  vi.stubGlobal('fetch', ask);
  ask.mockImplementation(async () =>
    Response.json({ lines: [], last: 7, gap: false, commands: [] }),
  );
});
afterEach(() => {
  stop();
  vi.useRealTimers();
  vi.unstubAllGlobals();
});

describe('asking for console lines', () => {
  it('happens every second, each time from the last line on', async () => {
    stop = followConsole('1', heard);
    await seconds(3.5);
    expect(ask.mock.calls.map(([url]) => url)).toEqual([
      '/api/servers/1/minecraft/console?after=0',
      ...Array<string>(3).fill('/api/servers/1/minecraft/console?after=7'),
    ]);
    expect(heard.answer).toHaveBeenCalledTimes(4);
  });

  it('stops for good when the console is closed', async () => {
    stop = followConsole('1', heard);
    await seconds(2.5);
    const before = ask.mock.calls.length;
    stop();
    await seconds(60);
    turn(true);
    turn(false);
    await seconds(60);
    expect(ask).toHaveBeenCalledTimes(before);
    expect(tab.turned.size).toBe(0);
  });

  it('does not go on after an answer that comes when it is closed already', async () => {
    let say = (_: Response) => {};
    ask.mockImplementationOnce(() => new Promise((resolve) => (say = resolve)));
    stop = followConsole('1', heard);
    stop();
    say(Response.json({ lines: [], last: 9, gap: false, commands: [] }));
    await seconds(60);
    expect(ask).toHaveBeenCalledTimes(1);
    expect(heard.answer).not.toHaveBeenCalled();
  });

  it('a tab in the background asks nothing, and goes on when it is back', async () => {
    stop = followConsole('1', heard);
    await seconds(1.5);
    const before = ask.mock.calls.length;
    turn(true);
    await seconds(120);
    expect(ask).toHaveBeenCalledTimes(before);
    turn(false);
    await seconds(0);
    expect(ask).toHaveBeenCalledTimes(before + 1);

    stop();
    tab.hidden = true;
    stop = followConsole('1', heard);
    await seconds(120);
    expect(ask).toHaveBeenCalledTimes(before + 1);
  });

  it('asks less often after trouble, and says so when it may not see it any more', async () => {
    ask.mockImplementation(async () => new Response('', { status: 503 }));
    stop = followConsole('1', heard);
    await seconds(4.5);
    expect(ask).toHaveBeenCalledTimes(1);
    expect(heard.trouble).toHaveBeenCalledTimes(1);
    ask.mockImplementation(async () => new Response('', { status: 404 }));
    await seconds(1);
    expect(heard.shut).toHaveBeenCalledTimes(1);
  });
});
