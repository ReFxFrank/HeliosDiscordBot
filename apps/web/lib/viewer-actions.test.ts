import { describe, expect, it, vi } from 'vitest';

/** The viewer site's own Sign out: it clears the session cookie, and only that. */

const jar = vi.hoisted(() => ({ set: vi.fn() }));
vi.mock('next/headers', () => ({ cookies: async () => jar }));

const { signOutViewer } = await import('./viewer-actions');
const { VIEWER_SESSION_COOKIE, viewerSessionCookieOptions } = await import('./viewer-session');

describe('signOutViewer', () => {
  it('expires the session cookie with the options it was set with', async () => {
    await expect(signOutViewer()).resolves.toEqual({ ok: true });
    expect(jar.set).toHaveBeenCalledTimes(1);
    expect(jar.set).toHaveBeenCalledWith(VIEWER_SESSION_COOKIE, '', {
      ...viewerSessionCookieOptions(),
      maxAge: 0,
    });
    const [, , options] = jar.set.mock.calls[0] as [string, string, { httpOnly: boolean; path: string }];
    expect(options).toMatchObject({ httpOnly: true, path: '/', sameSite: 'lax' });
  });
});
