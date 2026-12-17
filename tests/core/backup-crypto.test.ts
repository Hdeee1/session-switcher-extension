import { describe, expect, it } from 'vitest';
import { decryptBackup, encryptBackup } from '../../src/core/backup-crypto.js';
import { SessionSwitcherError } from '../../src/core/errors.js';
import type { ExtensionStorageData } from '../../src/core/types.js';

const SAMPLE_DATA: ExtensionStorageData = {
  domainGroups: {
    grp_1: {
      id: 'grp_1',
      name: 'hoyolab.com',
      domains: ['hoyolab.com', 'hoyoverse.com'],
      activeProfileId: 'prof_1',
    },
  },
  profiles: {
    prof_1: {
      id: 'prof_1',
      groupId: 'grp_1',
      label: 'Akun Utama',
      updatedAt: 1765935300000,
      cookies: [
        {
          name: 'ltoken_v2',
          value: 'super-secret-token-value',
          domain: '.hoyolab.com',
          hostOnly: false,
          path: '/',
          secure: true,
          httpOnly: true,
          sameSite: 'no_restriction',
          session: false,
          expirationDate: 1797471300,
        },
      ],
      storageByOrigin: {
        'https://act.hoyolab.com': {
          localStorage: { uid: '12345' },
          sessionStorage: { step: '1' },
        },
      },
    },
  },
};

describe('backup-crypto AES-256-GCM encryption', () => {
  it('should encrypt without leaking plaintext and decrypt cleanly with matching passphrase', async () => {
    const envelope = await encryptBackup(SAMPLE_DATA, 'strong-passphrase', {
      iterations: 10_000,
      now: 1765935300000,
    });

    expect(envelope.version).toBe(1);
    expect(envelope.kdf).toBe('PBKDF2-SHA256');
    expect(envelope.cipher).toBe('AES-256-GCM');
    expect(JSON.stringify(envelope)).not.toContain('super-secret-token-value');
    expect(JSON.stringify(envelope)).not.toContain('hoyolab.com');

    const restored = await decryptBackup(envelope, 'strong-passphrase');
    expect(restored).toEqual(SAMPLE_DATA);
  });

  it('should reject short passphrases, wrong passphrases, and malformed envelopes', async () => {
    await expect(encryptBackup(SAMPLE_DATA, 'short')).rejects.toThrow(SessionSwitcherError);

    const envelope = await encryptBackup(SAMPLE_DATA, 'correct-passphrase', {
      iterations: 10_000,
    });

    await expect(decryptBackup(envelope, 'wrong-passphrase')).rejects.toThrow(
      'Passphrase salah atau file cadangan telah dimodifikasi.',
    );
    await expect(decryptBackup(envelope, '')).rejects.toThrow(SessionSwitcherError);
    await expect(decryptBackup({ version: 2 }, 'correct-passphrase')).rejects.toThrow(
      SessionSwitcherError,
    );
    await expect(
      decryptBackup({ ...envelope, salt: 'not-valid-base64!!!' }, 'correct-passphrase'),
    ).rejects.toThrow(SessionSwitcherError);
  });
});
