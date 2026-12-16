import { describe, expect, it } from 'vitest';
import { previewResponse } from './twitch-command-preview';

describe('previewResponse', () => {
  it('turns variables into labels around the plain text', () => {
    expect(previewResponse('$(user) has resurfaced! Welcome back 💚')).toEqual([
      { kind: 'var', label: 'user' },
      { kind: 'text', text: ' has resurfaced! Welcome back 💚' },
    ]);
  });

  it('never shows a variable’s arguments (a customapi address with a key)', () => {
    const parts = previewResponse('Weather: $(customapi https://api.example.com/w?key=SECRET&q=$(1))');
    expect(JSON.stringify(parts)).not.toContain('SECRET');
    expect(parts).toEqual([
      { kind: 'text', text: 'Weather: ' },
      { kind: 'var', label: 'web lookup' },
    ]);
  });

  it('names word arguments', () => {
    expect(previewResponse('$(1) and $(2:)')).toEqual([
      { kind: 'var', label: 'word 1' },
      { kind: 'text', text: ' and ' },
      { kind: 'var', label: 'words' },
    ]);
  });

  it('stops at an unclosed $( so its tail stays hidden', () => {
    expect(previewResponse('Hi $(customapi https://x.test/?key=SECRET')).toEqual([
      { kind: 'text', text: 'Hi ' },
      { kind: 'var', label: 'variable' },
    ]);
  });

  it('labels odd names generically', () => {
    expect(previewResponse('$(%%%)')).toEqual([{ kind: 'var', label: 'variable' }]);
  });
});
