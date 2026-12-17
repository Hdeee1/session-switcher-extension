import type { ExtensionStorageData, OriginStorageSnapshot, StoredCookie } from '../core/types.js';

export interface BrowserTabInfo {
  readonly id: number;
  readonly url?: string;
  readonly cookieStoreId?: string;
}

export interface CookieSetSummary {
  readonly restored: number;
  readonly failed: number;
}

export interface StorageRepository {
  load(): Promise<ExtensionStorageData>;
  save(data: ExtensionStorageData): Promise<void>;
}

export interface CookieGateway {
  getAllForDomains(domains: readonly string[], storeId?: string): Promise<StoredCookie[]>;
  removeCookies(cookies: readonly StoredCookie[], storeId?: string): Promise<number>;
  setCookies(cookies: readonly StoredCookie[], storeId?: string): Promise<CookieSetSummary>;
}

export interface TabGateway {
  getActiveTab(): Promise<BrowserTabInfo | null>;
  listAllTabs(): Promise<BrowserTabInfo[]>;
  findMatchingTabs(domains: readonly string[], cookieStoreId?: string): Promise<BrowserTabInfo[]>;
  captureTabStorage(tabId: number): Promise<OriginStorageSnapshot | null>;
  clearTabStorage(tabId: number): Promise<boolean>;
  restoreTabStorage(tabId: number, snapshot: OriginStorageSnapshot): Promise<boolean>;
  reloadTab(tabId: number): Promise<boolean>;
}

export interface BadgeGateway {
  setTabBadge(tabId: number, text: string, backgroundColor: string): Promise<void>;
  clearTabBadge(tabId: number): Promise<void>;
}
