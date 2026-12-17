import { SessionSwitcherError } from './errors.js';
import { validateStorageData } from './storage-model.js';
import type { EncryptedBackupEnvelope, ExtensionStorageData } from './types.js';

export const DEFAULT_PBKDF2_ITERATIONS = 600_000;
const MIN_PASSPHRASE_LENGTH = 8;
const SALT_BYTES = 16;
const IV_BYTES = 12;
const MIN_ALLOWED_ITERATIONS = 10_000;
const MAX_ALLOWED_ITERATIONS = 2_000_000;

function assertValidPassphrase(passphrase: string): void {
  if (passphrase.length < MIN_PASSPHRASE_LENGTH) {
    throw new SessionSwitcherError(
      'INVALID_PASSPHRASE',
      `Passphrase minimal ${String(MIN_PASSPHRASE_LENGTH)} karakter.`,
    );
  }
}

function bytesToBase64(bytes: Uint8Array): string {
  const chunkSize = 0x8000;
  let binary = '';
  for (let offset = 0; offset < bytes.length; offset += chunkSize) {
    const slice = bytes.subarray(offset, offset + chunkSize);
    binary += String.fromCharCode(...slice);
  }
  return btoa(binary);
}

function base64ToBytes(encoded: string): Uint8Array<ArrayBuffer> {
  try {
    const binary = atob(encoded);
    const buffer = new ArrayBuffer(binary.length);
    const bytes = new Uint8Array(buffer);
    for (let i = 0; i < binary.length; i += 1) {
      bytes[i] = binary.charCodeAt(i);
    }
    return bytes;
  } catch (error) {
    throw new SessionSwitcherError(
      'INVALID_BACKUP_FORMAT',
      'Encoding base64 pada file cadangan tidak valid.',
      { cause: error },
    );
  }
}

async function deriveAesKey(
  passphrase: string,
  salt: Uint8Array<ArrayBuffer>,
  iterations: number,
  usages: KeyUsage[],
): Promise<CryptoKey> {
  const encoder = new TextEncoder();
  const baseKey = await crypto.subtle.importKey(
    'raw',
    encoder.encode(passphrase),
    'PBKDF2',
    false,
    ['deriveKey'],
  );

  return crypto.subtle.deriveKey(
    {
      name: 'PBKDF2',
      salt,
      iterations,
      hash: 'SHA-256',
    },
    baseKey,
    { name: 'AES-GCM', length: 256 },
    false,
    usages,
  );
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}

function parseEnvelope(raw: unknown): EncryptedBackupEnvelope {
  if (!isRecord(raw)) {
    throw new SessionSwitcherError('INVALID_BACKUP_FORMAT', 'Format file cadangan tidak valid.');
  }

  if (
    raw['version'] !== 1 ||
    raw['kdf'] !== 'PBKDF2-SHA256' ||
    raw['cipher'] !== 'AES-256-GCM' ||
    typeof raw['iterations'] !== 'number' ||
    !Number.isInteger(raw['iterations']) ||
    raw['iterations'] < MIN_ALLOWED_ITERATIONS ||
    raw['iterations'] > MAX_ALLOWED_ITERATIONS ||
    typeof raw['salt'] !== 'string' ||
    typeof raw['iv'] !== 'string' ||
    typeof raw['ciphertext'] !== 'string' ||
    typeof raw['exportedAt'] !== 'number'
  ) {
    throw new SessionSwitcherError(
      'INVALID_BACKUP_FORMAT',
      'Struktur envelope cadangan terenkripsi tidak dikenali atau rusak.',
    );
  }

  return {
    version: 1,
    kdf: 'PBKDF2-SHA256',
    iterations: raw['iterations'],
    cipher: 'AES-256-GCM',
    salt: raw['salt'],
    iv: raw['iv'],
    ciphertext: raw['ciphertext'],
    exportedAt: raw['exportedAt'],
  };
}

export interface EncryptBackupOptions {
  readonly iterations?: number;
  readonly now?: number;
}

export async function encryptBackup(
  data: ExtensionStorageData,
  passphrase: string,
  options?: EncryptBackupOptions,
): Promise<EncryptedBackupEnvelope> {
  assertValidPassphrase(passphrase);

  const iterations = options?.iterations ?? DEFAULT_PBKDF2_ITERATIONS;
  const salt = new Uint8Array(new ArrayBuffer(SALT_BYTES));
  const iv = new Uint8Array(new ArrayBuffer(IV_BYTES));
  crypto.getRandomValues(salt);
  crypto.getRandomValues(iv);

  const key = await deriveAesKey(passphrase, salt, iterations, ['encrypt']);
  const plaintext = new TextEncoder().encode(JSON.stringify(data));
  const encryptedBuffer = await crypto.subtle.encrypt({ name: 'AES-GCM', iv }, key, plaintext);

  return {
    version: 1,
    kdf: 'PBKDF2-SHA256',
    iterations,
    cipher: 'AES-256-GCM',
    salt: bytesToBase64(salt),
    iv: bytesToBase64(iv),
    ciphertext: bytesToBase64(new Uint8Array(encryptedBuffer)),
    exportedAt: options?.now ?? Date.now(),
  };
}

export async function decryptBackup(
  raw: unknown,
  passphrase: string,
): Promise<ExtensionStorageData> {
  if (!passphrase) {
    throw new SessionSwitcherError('INVALID_PASSPHRASE', 'Masukkan passphrase untuk mendekripsi.');
  }

  const envelope = parseEnvelope(raw);
  const salt = base64ToBytes(envelope.salt);
  const iv = base64ToBytes(envelope.iv);
  const ciphertext = base64ToBytes(envelope.ciphertext);

  if (salt.length !== SALT_BYTES || iv.length !== IV_BYTES || ciphertext.length === 0) {
    throw new SessionSwitcherError(
      'INVALID_BACKUP_FORMAT',
      'Parameter kriptografi cadangan rusak.',
    );
  }

  const key = await deriveAesKey(passphrase, salt, envelope.iterations, ['decrypt']);

  let decryptedBuffer: ArrayBuffer;
  try {
    decryptedBuffer = await crypto.subtle.decrypt({ name: 'AES-GCM', iv }, key, ciphertext);
  } catch (error) {
    throw new SessionSwitcherError(
      'BACKUP_DECRYPT_FAILED',
      'Passphrase salah atau file cadangan telah dimodifikasi.',
      { cause: error },
    );
  }

  let parsedJson: unknown;
  try {
    const decoded = new TextDecoder().decode(decryptedBuffer);
    parsedJson = JSON.parse(decoded) as unknown;
  } catch (error) {
    throw new SessionSwitcherError(
      'INVALID_BACKUP_FORMAT',
      'Isi cadangan hasil dekripsi bukan JSON yang valid.',
      { cause: error },
    );
  }

  return validateStorageData(parsedJson);
}
