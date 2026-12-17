import type { ErrorCode } from './errors.js';

export type CookieSameSite = 'unspecified' | 'no_restriction' | 'lax' | 'strict';

export interface CookiePartitionKey {
  readonly topLevelSite?: string | undefined;
  readonly hasCrossSiteAncestor?: boolean | undefined;
}

export interface StoredCookie {
  readonly name: string;
  readonly value: string;
  readonly domain: string;
  readonly hostOnly: boolean;
  readonly path: string;
  readonly secure: boolean;
  readonly httpOnly: boolean;
  readonly sameSite: CookieSameSite;
  readonly session: boolean;
  readonly expirationDate?: number;
  readonly partitionKey?: CookiePartitionKey;
}

export interface OriginStorageSnapshot {
  readonly localStorage: Readonly<Record<string, string>>;
  readonly sessionStorage: Readonly<Record<string, string>>;
}

export interface SessionProfile {
  readonly id: string;
  readonly groupId: string;
  readonly label: string;
  readonly updatedAt: number;
  readonly cookies: readonly StoredCookie[];
  readonly storageByOrigin: Readonly<Record<string, OriginStorageSnapshot>>;
}

export interface DomainGroup {
  readonly id: string;
  readonly name: string;
  readonly domains: readonly string[];
  readonly activeProfileId: string | null;
}

export interface ExtensionStorageData {
  readonly domainGroups: Readonly<Record<string, DomainGroup>>;
  readonly profiles: Readonly<Record<string, SessionProfile>>;
}

export interface SiteContext {
  readonly url: string;
  readonly origin: string;
  readonly hostname: string;
  readonly rootDomain: string;
}

export interface ProfileSummary {
  readonly id: string;
  readonly groupId: string;
  readonly label: string;
  readonly updatedAt: number;
  readonly cookieCount: number;
  readonly originCount: number;
  readonly isActive: boolean;
}

export type PopupState =
  | {
      readonly status: 'unsupported';
      readonly reason: string;
    }
  | {
      readonly status: 'ready';
      readonly tabId: number;
      readonly site: SiteContext;
      readonly group: DomainGroup;
      readonly profiles: readonly ProfileSummary[];
    };

export type ImportMode = 'merge' | 'replace';

export interface EncryptedBackupEnvelope {
  readonly version: 1;
  readonly kdf: 'PBKDF2-SHA256';
  readonly iterations: number;
  readonly cipher: 'AES-256-GCM';
  readonly salt: string;
  readonly iv: string;
  readonly ciphertext: string;
  readonly exportedAt: number;
}

export interface ImportResult {
  readonly mode: ImportMode;
  readonly groupCount: number;
  readonly profileCount: number;
}

export type RuntimeRequest =
  | { readonly type: 'GET_POPUP_STATE' }
  | {
      readonly type: 'SAVE_SESSION';
      readonly label: string;
      readonly overwriteProfileId?: string;
    }
  | {
      readonly type: 'SWITCH_PROFILE';
      readonly profileId: string;
    }
  | { readonly type: 'CLEAN_SESSION' }
  | {
      readonly type: 'ADD_DOMAIN_TO_GROUP';
      readonly groupId: string;
      readonly domain: string;
    }
  | {
      readonly type: 'REMOVE_DOMAIN_FROM_GROUP';
      readonly groupId: string;
      readonly domain: string;
    }
  | {
      readonly type: 'RENAME_PROFILE';
      readonly profileId: string;
      readonly label: string;
    }
  | {
      readonly type: 'DELETE_PROFILE';
      readonly profileId: string;
    }
  | {
      readonly type: 'EXPORT_BACKUP';
      readonly passphrase: string;
    }
  | {
      readonly type: 'IMPORT_BACKUP';
      readonly rawJson: string;
      readonly passphrase: string;
      readonly mode: ImportMode;
    };

export interface SwitchResult {
  readonly profileLabel: string;
  readonly restoredCookies: number;
  readonly failedCookies: number;
  readonly reloadedTabs: number;
  readonly autoSavedProfileLabel?: string;
}

export interface CleanResult {
  readonly removedCookies: number;
  readonly clearedTabs: number;
}

export type RuntimeResponse<T = unknown> =
  | { readonly ok: true; readonly data: T }
  | { readonly ok: false; readonly code: ErrorCode; readonly error: string };
