import { describe, expect, it } from 'vitest';
import { formatBadgeText } from '../../src/core/badge.js';

describe('formatBadgeText', () => {
  it('should create concise uppercase initials for multi-word labels', () => {
    expect(formatBadgeText('Akun Utama')).toBe('AU');
    expect(formatBadgeText('Alt 1')).toBe('A1');
    expect(formatBadgeText('Main HoYo Asia')).toBe('MHA');
    expect(formatBadgeText('  Akun   Kedua   ')).toBe('AK');
  });

  it('should take up to 3 uppercase characters for single-word labels and handle empty input', () => {
    expect(formatBadgeText('Main')).toBe('MAI');
    expect(formatBadgeText('A')).toBe('A');
    expect(formatBadgeText('   ')).toBe('');
  });
});
