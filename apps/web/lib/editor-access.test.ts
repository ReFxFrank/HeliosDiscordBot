import type { Session } from 'next-auth';
import { afterEach, describe, expect, it, vi } from 'vitest';

vi.mock('../auth', () => ({ auth: vi.fn() }));
vi.mock('./bot-presence', () => ({ isBotInGuild: vi.fn() }));
vi.mock('./rate-limit', () => ({ enforceMutationRateLimit: vi.fn() }));

import { canOpenEditor, isEditorUserId } from './editor-access';

const person = (id?: string) => ({ user: id ? { id } : undefined }) as unknown as Session;

describe('who may open the video editor', () => {
  afterEach(() => vi.unstubAllEnvs());

  it('is the people on the list, and nobody when it is empty', () => {
    expect(isEditorUserId('42', ' 41, 42 ')).toBe(true);
    expect(isEditorUserId('4', '41,42')).toBe(false);
    expect(isEditorUserId('42', '')).toBe(false);
    expect(isEditorUserId('', ',')).toBe(false);
  });

  it('is the bot’s owners too, and never somebody without an id', () => {
    vi.stubEnv('OWNER_IDS', '7');
    vi.stubEnv('EDITOR_USER_IDS', '42');
    expect(canOpenEditor(person('7'))).toBe(true);
    expect(canOpenEditor(person('42'))).toBe(true);
    expect(canOpenEditor(person('8'))).toBe(false);
    expect(canOpenEditor(person())).toBe(false);
  });
});
