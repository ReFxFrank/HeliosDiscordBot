import { describe, expect, it } from 'vitest';
import {
  fivemHostProblem,
  fivemHostSyntaxProblem,
  isBlockedAddress,
  mappedIPv4,
} from './fivem-host';

describe('fivemHostSyntaxProblem', () => {
  it.each(['', 'play.refx.gg', ' play.refx.gg ', '15.235.113.87', '[2606:4700::1]'])(
    'accepts %j',
    (host) => {
      expect(fivemHostSyntaxProblem(host)).toBeNull();
    },
  );

  it.each([
    'postgres',
    'tts:5000/voices#',
    '169.254.169.254/latest/x?',
    'user@play.refx.gg',
    'play.refx.gg:30120',
    'http://play.refx.gg',
    '127.0.0.1',
    '10.0.0.1',
    '172.18.0.1',
    '[::1]',
    '0x7f.0.0.1',
    '127.1',
    'db.internal',
    'printer.local',
  ])('refuses %j', (host) => {
    expect(fivemHostSyntaxProblem(host)).toEqual(expect.any(String));
  });
});

describe('fivemHostProblem', () => {
  it('refuses a name that resolves to a private address', async () => {
    await expect(fivemHostProblem('play.example.com', async () => ['10.0.0.8'])).resolves.toMatch(
      /private network/,
    );
    await expect(
      fivemHostProblem('play.example.com', async () => ['15.235.113.87', '127.0.0.1']),
    ).resolves.toMatch(/private network/);
  });

  it('accepts a public name, and a name that doesn’t resolve yet', async () => {
    await expect(
      fivemHostProblem('play.example.com', async () => ['15.235.113.87']),
    ).resolves.toBeNull();
    await expect(
      fivemHostProblem('play.example.com', async () => {
        throw new Error('ENOTFOUND');
      }),
    ).resolves.toBeNull();
  });

  it('never resolves IP literals or empty hosts', async () => {
    const resolve = async () => {
      throw new Error('should not be called');
    };
    await expect(fivemHostProblem('', resolve)).resolves.toBeNull();
    await expect(fivemHostProblem('15.235.113.87', resolve)).resolves.toBeNull();
  });
});

describe('fivemHostProblem DNS timeout', () => {
  it('stops waiting on a hung resolver instead of stalling the action', async () => {
    const started = Date.now();
    const hung = () => new Promise<string[]>(() => undefined);
    await expect(fivemHostProblem('play.example.com', hung, 50)).resolves.toBeNull();
    expect(Date.now() - started).toBeLessThan(2000);
  });

  it('still refuses a private answer that arrives in time', async () => {
    const slowPrivate = () =>
      new Promise<string[]>((resolve) => setTimeout(() => resolve(['127.0.0.1']), 10));
    await expect(fivemHostProblem('play.example.com', slowPrivate, 1000)).resolves.toMatch(
      /private network/,
    );
  });
});

describe('isBlockedAddress', () => {
  it('matches the bot’s ranges', () => {
    expect(isBlockedAddress('169.254.169.254')).toBe(true);
    expect(isBlockedAddress('::ffff:192.168.1.1')).toBe(true);
    expect(isBlockedAddress('8.8.8.8')).toBe(false);
  });

  it('closes the IPv6 wrappers and reserved gaps', () => {
    for (const ip of [
      '::127.0.0.1',
      '::7f00:1',
      '::ffff:7f00:1',
      '0:0:0:0:0:ffff:a9fe:a9fe',
      '::ffff:0:7f00:1',
      'fec0::1',
      '64:ff9b:1::1',
      '2001:0:4136:e378::1',
      '3fff::1',
      '4000::1',
      'fe80::1%eth0',
      '192.88.99.1',
    ]) {
      expect(isBlockedAddress(ip), ip).toBe(true);
    }
    for (const ip of ['2606:4700::1111', '2001:4860:4860::8888', '::ffff:808:808']) {
      expect(isBlockedAddress(ip), ip).toBe(false);
    }
    expect(fivemHostSyntaxProblem('::127.0.0.1')).toEqual(expect.any(String));
    expect(fivemHostSyntaxProblem('[fec0::1]')).toEqual(expect.any(String));
  });

  it('unwraps both spellings of an IPv4-mapped address', () => {
    expect(mappedIPv4('::ffff:127.0.0.1')).toBe('127.0.0.1');
    expect(mappedIPv4('::ffff:7f00:1')).toBe('127.0.0.1');
    expect(mappedIPv4('2606:4700::1')).toBeNull();
  });
});
