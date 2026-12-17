import { describe, expect, it } from 'vitest';
import { EXTENSION_VERSION } from '../src/core/version.js';

describe('bootstrap smoke test', () => {
  it('should expose extension version constant', () => {
    expect(EXTENSION_VERSION).toBe('0.1.0');
  });
});
