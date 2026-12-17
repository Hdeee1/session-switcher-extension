export type ErrorCode =
  | 'UNSUPPORTED_URL'
  | 'INVALID_DOMAIN'
  | 'DOMAIN_CONFLICT'
  | 'GROUP_NOT_FOUND'
  | 'CANNOT_REMOVE_LAST_DOMAIN'
  | 'PROFILE_NOT_FOUND'
  | 'INVALID_LABEL'
  | 'INVALID_REQUEST'
  | 'STORAGE_CORRUPT'
  | 'COOKIE_OPERATION_FAILED'
  | 'TAB_NOT_FOUND'
  | 'INVALID_PASSPHRASE'
  | 'INVALID_BACKUP_FORMAT'
  | 'BACKUP_DECRYPT_FAILED'
  | 'NO_SWITCH_TARGET';

export class SessionSwitcherError extends Error {
  public readonly code: ErrorCode;

  constructor(code: ErrorCode, message: string, options?: { cause?: unknown }) {
    super(message, options);
    this.name = 'SessionSwitcherError';
    this.code = code;
  }
}

export function toErrorMessage(error: unknown): string {
  if (error instanceof Error) {
    return error.message;
  }
  return 'Terjadi kesalahan yang tidak diketahui.';
}
