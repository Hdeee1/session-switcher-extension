import {
  deduplicateCookies,
  toCookieRemoveDetails,
  toCookieSetDetails,
  toStoredCookie,
} from '../core/cookies.js';
import { doesUrlMatchDomains, isInjectableUrl } from '../core/domain.js';
import { logError, logWarn } from '../core/logger.js';
import { validateStorageData } from '../core/storage-model.js';
import type { ExtensionStorageData, OriginStorageSnapshot, StoredCookie } from '../core/types.js';
import type {
  BadgeGateway,
  BrowserTabInfo,
  CookieGateway,
  CookieSetSummary,
  StorageRepository,
  TabGateway,
} from './ports.js';

const STORAGE_KEYS = ['domainGroups', 'profiles'] as const;

export class ChromeStorageRepository implements StorageRepository {
  public async load(): Promise<ExtensionStorageData> {
    const raw = await chrome.storage.local.get([...STORAGE_KEYS]);
    return validateStorageData(raw);
  }

  public async save(data: ExtensionStorageData): Promise<void> {
    await chrome.storage.local.set({
      domainGroups: data.domainGroups,
      profiles: data.profiles,
    });
  }
}

export class ChromeCookieGateway implements CookieGateway {
  public async getAllForDomains(
    domains: readonly string[],
    storeId?: string,
  ): Promise<StoredCookie[]> {
    const batches = await Promise.all(
      domains.map(async (domain) => {
        const query: chrome.cookies.GetAllDetails = { domain, partitionKey: {} };
        if (storeId) {
          query.storeId = storeId;
        }
        try {
          const cookies = await chrome.cookies.getAll(query);
          return cookies.map((cookie) => toStoredCookie(cookie));
        } catch {
          // Fallback for Chromium builds that reject empty partitionKey filter.
          const fallbackQuery: chrome.cookies.GetAllDetails = { domain };
          if (storeId) {
            fallbackQuery.storeId = storeId;
          }
          const cookies = await chrome.cookies.getAll(fallbackQuery);
          return cookies.map((cookie) => toStoredCookie(cookie));
        }
      }),
    );

    return deduplicateCookies(batches.flat());
  }

  public async removeCookies(cookies: readonly StoredCookie[], storeId?: string): Promise<number> {
    const results = await Promise.allSettled(
      cookies.map((cookie) => chrome.cookies.remove(toCookieRemoveDetails(cookie, storeId))),
    );

    let removed = 0;
    for (const [index, result] of results.entries()) {
      if (result.status === 'fulfilled' && Boolean(result.value)) {
        removed += 1;
      } else if (result.status === 'rejected') {
        const target = cookies[index];
        logWarn('cookie_remove_failed', {
          name: target?.name,
          domain: target?.domain,
        });
      }
    }
    return removed;
  }

  public async setCookies(
    cookies: readonly StoredCookie[],
    storeId?: string,
  ): Promise<CookieSetSummary> {
    const results = await Promise.allSettled(
      cookies.map((cookie) => chrome.cookies.set(toCookieSetDetails(cookie, storeId))),
    );

    let restored = 0;
    let failed = 0;
    for (const [index, result] of results.entries()) {
      if (result.status === 'fulfilled' && Boolean(result.value)) {
        restored += 1;
      } else {
        failed += 1;
        const target = cookies[index];
        const reason: unknown =
          result.status === 'rejected' ? result.reason : 'chrome.cookies.set returned empty result';
        logError('cookie_set_failed', reason, {
          name: target?.name,
          domain: target?.domain,
          hostOnly: target?.hostOnly,
        });
      }
    }

    return { restored, failed };
  }
}

function readPageStorageInTab(): OriginStorageSnapshot {
  const localData: Record<string, string> = {};
  for (let i = 0; i < window.localStorage.length; i += 1) {
    const key = window.localStorage.key(i);
    if (key !== null) {
      const value = window.localStorage.getItem(key);
      if (value !== null) {
        localData[key] = value;
      }
    }
  }

  const sessionData: Record<string, string> = {};
  for (let i = 0; i < window.sessionStorage.length; i += 1) {
    const key = window.sessionStorage.key(i);
    if (key !== null) {
      const value = window.sessionStorage.getItem(key);
      if (value !== null) {
        sessionData[key] = value;
      }
    }
  }

  return {
    localStorage: localData,
    sessionStorage: sessionData,
  };
}

function clearPageStorageInTab(): void {
  window.localStorage.clear();
  window.sessionStorage.clear();
}

function restorePageStorageInTab(snapshot: OriginStorageSnapshot): void {
  window.localStorage.clear();
  for (const [key, value] of Object.entries(snapshot.localStorage)) {
    window.localStorage.setItem(key, value);
  }
  window.sessionStorage.clear();
  for (const [key, value] of Object.entries(snapshot.sessionStorage)) {
    window.sessionStorage.setItem(key, value);
  }
}

export class ChromeTabGateway implements TabGateway {
  private async resolveCookieStoreId(tabId: number): Promise<string | undefined> {
    try {
      const stores = await chrome.cookies.getAllCookieStores();
      const match = stores.find((store) => store.tabIds.includes(tabId));
      return match?.id;
    } catch {
      return undefined;
    }
  }

  public async getActiveTab(): Promise<BrowserTabInfo | null> {
    const tabs = await chrome.tabs.query({ active: true, currentWindow: true });
    const tab = tabs[0];
    if (tab?.id === undefined) {
      return null;
    }

    const cookieStoreId = await this.resolveCookieStoreId(tab.id);
    const info: BrowserTabInfo = { id: tab.id };
    let result: BrowserTabInfo = info;
    if (tab.url !== undefined) {
      result = { ...result, url: tab.url };
    }
    if (cookieStoreId !== undefined) {
      result = { ...result, cookieStoreId };
    }
    return result;
  }

  public async listAllTabs(): Promise<BrowserTabInfo[]> {
    const allTabs = await chrome.tabs.query({});
    const result: BrowserTabInfo[] = [];
    for (const tab of allTabs) {
      if (tab.id === undefined) {
        continue;
      }
      result.push(tab.url !== undefined ? { id: tab.id, url: tab.url } : { id: tab.id });
    }
    return result;
  }

  public async findMatchingTabs(
    domains: readonly string[],
    cookieStoreId?: string,
  ): Promise<BrowserTabInfo[]> {
    const allTabs = await chrome.tabs.query({});
    const storeTabSet = cookieStoreId
      ? new Set(
          (await chrome.cookies.getAllCookieStores()).find((store) => store.id === cookieStoreId)
            ?.tabIds ?? [],
        )
      : null;

    const matching: BrowserTabInfo[] = [];
    for (const tab of allTabs) {
      if (tab.id === undefined || !doesUrlMatchDomains(tab.url, domains)) {
        continue;
      }
      if (storeTabSet && !storeTabSet.has(tab.id)) {
        continue;
      }
      const entry: BrowserTabInfo =
        tab.url !== undefined ? { id: tab.id, url: tab.url } : { id: tab.id };
      matching.push(cookieStoreId ? { ...entry, cookieStoreId } : entry);
    }
    return matching;
  }

  public async captureTabStorage(tabId: number): Promise<OriginStorageSnapshot | null> {
    try {
      const tab = await chrome.tabs.get(tabId);
      if (!isInjectableUrl(tab.url)) {
        return null;
      }
      const results = await chrome.scripting.executeScript({
        target: { tabId },
        func: readPageStorageInTab,
      });
      return results[0]?.result ?? null;
    } catch (error) {
      logWarn('tab_storage_capture_skipped', {
        tabId,
        reason: error instanceof Error ? error.message : String(error),
      });
      return null;
    }
  }

  public async clearTabStorage(tabId: number): Promise<boolean> {
    try {
      const tab = await chrome.tabs.get(tabId);
      if (!isInjectableUrl(tab.url)) {
        return false;
      }
      await chrome.scripting.executeScript({
        target: { tabId },
        func: clearPageStorageInTab,
      });
      return true;
    } catch (error) {
      logWarn('tab_storage_clear_skipped', {
        tabId,
        reason: error instanceof Error ? error.message : String(error),
      });
      return false;
    }
  }

  public async restoreTabStorage(tabId: number, snapshot: OriginStorageSnapshot): Promise<boolean> {
    try {
      const tab = await chrome.tabs.get(tabId);
      if (!isInjectableUrl(tab.url)) {
        return false;
      }
      await chrome.scripting.executeScript({
        target: { tabId },
        func: restorePageStorageInTab,
        args: [snapshot],
      });
      return true;
    } catch (error) {
      logWarn('tab_storage_restore_skipped', {
        tabId,
        reason: error instanceof Error ? error.message : String(error),
      });
      return false;
    }
  }

  public async reloadTab(tabId: number): Promise<boolean> {
    try {
      await chrome.tabs.reload(tabId);
      return true;
    } catch (error) {
      logWarn('tab_reload_failed', {
        tabId,
        reason: error instanceof Error ? error.message : String(error),
      });
      return false;
    }
  }
}

export class ChromeBadgeGateway implements BadgeGateway {
  public async setTabBadge(tabId: number, text: string, backgroundColor: string): Promise<void> {
    try {
      await chrome.action.setBadgeText({ tabId, text });
      await chrome.action.setBadgeBackgroundColor({ tabId, color: backgroundColor });
      await chrome.action.setBadgeTextColor({ tabId, color: '#FFFFFF' });
    } catch (error) {
      logWarn('badge_set_failed', {
        tabId,
        reason: error instanceof Error ? error.message : String(error),
      });
    }
  }

  public async clearTabBadge(tabId: number): Promise<void> {
    try {
      await chrome.action.setBadgeText({ tabId, text: '' });
    } catch (error) {
      logWarn('badge_clear_failed', {
        tabId,
        reason: error instanceof Error ? error.message : String(error),
      });
    }
  }
}
