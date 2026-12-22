import { describe, expect, it } from 'vitest';
import { leavesFor } from '../components/ui/unsaved';

/** Which presses on a link are a reason to ask about unsaved changes. */

const HERE = new URL('https://thesleepyfroggo.com/dashboard/twitch/points?tab=games');

function link(href: string, attributes: Record<string, string> = {}) {
  const url = new URL(href, HERE);
  return {
    href: url.href,
    protocol: url.protocol,
    origin: url.origin,
    pathname: url.pathname,
    target: attributes.target ?? '',
    hasAttribute: (name: string) => name in attributes,
  };
}

describe('leavesFor', () => {
  it('asks for another page, here or elsewhere', () => {
    expect(leavesFor(link('/dashboard/twitch'), HERE)).toBe(
      'https://thesleepyfroggo.com/dashboard/twitch',
    );
    expect(leavesFor(link('/'), HERE)).toBe('https://thesleepyfroggo.com/');
    expect(leavesFor(link('https://id.twitch.tv/dashboard/twitch/points'), HERE)).not.toBeNull();
    expect(leavesFor(link('/dashboard', { target: '_self' }), HERE)).not.toBeNull();
  });

  it('stays quiet when the page stays open', () => {
    expect(leavesFor(link('/dashboard/twitch', { target: '_blank' }), HERE)).toBeNull();
    expect(leavesFor(link('/clip.mp3', { download: '' }), HERE)).toBeNull();
    expect(leavesFor(link('mailto:frog@example.com'), HERE)).toBeNull();
    expect(leavesFor(link('#checkin'), HERE)).toBeNull();
    expect(leavesFor(link('?tab=earning'), HERE)).toBeNull();
  });
});
