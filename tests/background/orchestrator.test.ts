import { describe, expect, it } from 'vitest';
import { SessionOrchestrator } from '../../src/background/orchestrator.js';
import type {
  BrowserTabInfo,
  CookieGateway,
  CookieSetSummary,
  StorageRepository,
  TabGateway,
} from '../../src/background/ports.js';
import { doesHostMatchDomain, doesUrlMatchDomains } from '../../src/core/domain.js';
import { createEmptyStorageData } from '../../src/core/storage-model.js';
import type {
  ExtensionStorageData,
  OriginStorageSnapshot,
  StoredCookie,
} from '../../src/core/types.js';

class InMemoryHarness {
  public storageData: ExtensionStorageData = createEmptyStorageData();
  public cookieJar: StoredCookie[] = [];
  public tabs: BrowserTabInfo[] = [];
  public activeTabId: number | null = null;
  public tabStorage = new Map<number, OriginStorageSnapshot>();
  public reloadedTabIds: number[] = [];

  public readonly storageRepo: StorageRepository = {
    load: () => Promise.resolve(this.storageData),
    save: (data) => {
      this.storageData = data;
      return Promise.resolve();
    },
  };

  public readonly cookieGateway: CookieGateway = {
    getAllForDomains: (domains) =>
      Promise.resolve(
        this.cookieJar.filter((cookie) =>
          domains.some((domain) => doesHostMatchDomain(cookie.domain, domain)),
        ),
      ),
    removeCookies: (cookies) => {
      const names = new Set(cookies.map((c) => `${c.name}|${c.domain}|${c.path}`));
      const before = this.cookieJar.length;
      this.cookieJar = this.cookieJar.filter((c) => !names.has(`${c.name}|${c.domain}|${c.path}`));
      return Promise.resolve(before - this.cookieJar.length);
    },
    setCookies: (cookies): Promise<CookieSetSummary> => {
      this.cookieJar.push(...cookies);
      return Promise.resolve({ restored: cookies.length, failed: 0 });
    },
  };

  public readonly tabGateway: TabGateway = {
    getActiveTab: () =>
      Promise.resolve(this.tabs.find((tab) => tab.id === this.activeTabId) ?? null),
    findMatchingTabs: (domains) =>
      Promise.resolve(this.tabs.filter((tab) => doesUrlMatchDomains(tab.url, domains))),
    captureTabStorage: (tabId) => Promise.resolve(this.tabStorage.get(tabId) ?? null),
    clearTabStorage: (tabId) => {
      this.tabStorage.set(tabId, { localStorage: {}, sessionStorage: {} });
      return Promise.resolve(true);
    },
    restoreTabStorage: (tabId, snapshot) => {
      this.tabStorage.set(tabId, snapshot);
      return Promise.resolve(true);
    },
    reloadTab: (tabId) => {
      this.reloadedTabIds.push(tabId);
      return Promise.resolve(true);
    },
  };
}

function makeCookie(overrides: Partial<StoredCookie>): StoredCookie {
  return {
    name: 'ltoken_v2',
    value: 'token-a',
    domain: '.hoyolab.com',
    hostOnly: false,
    path: '/',
    secure: true,
    httpOnly: true,
    sameSite: 'no_restriction',
    session: false,
    expirationDate: 1797471300,
    ...overrides,
  };
}

describe('SessionOrchestrator end-to-end flows', () => {
  it('should return unsupported state on internal browser URLs without crashing', async () => {
    const harness = new InMemoryHarness();
    harness.tabs = [{ id: 1, url: 'brave://extensions' }];
    harness.activeTabId = 1;

    const orchestrator = new SessionOrchestrator({
      storage: harness.storageRepo,
      cookies: harness.cookieGateway,
      tabs: harness.tabGateway,
    });

    const state = await orchestrator.getPopupState();
    expect(state.status).toBe('unsupported');
  });

  it('should isolate save, clean, and switch to active page only by default even when domains are grouped', async () => {
    const harness = new InMemoryHarness();
    harness.tabs = [
      { id: 10, url: 'https://music.youtube.com/library', cookieStoreId: '0' },
      { id: 11, url: 'https://www.youtube.com/watch?v=123', cookieStoreId: '0' },
      { id: 12, url: 'https://mail.google.com/mail/u/0/', cookieStoreId: '0' },
    ];
    harness.activeTabId = 10;
    harness.cookieJar = [
      makeCookie({ name: 'SAPISID', value: 'yt-A', domain: '.youtube.com' }),
      makeCookie({ name: 'SID', value: 'google-keep', domain: '.google.com' }),
    ];
    harness.tabStorage.set(10, {
      localStorage: { account: 'yt-music-A' },
      sessionStorage: { queue: 'A' },
    });
    harness.tabStorage.set(11, {
      localStorage: { account: 'yt-main-untouched' },
      sessionStorage: {},
    });
    harness.tabStorage.set(12, {
      localStorage: { mailUser: 'gmail-untouched' },
      sessionStorage: {},
    });

    let idSeq = 0;
    let clock = 1000;
    const orchestrator = new SessionOrchestrator({
      storage: harness.storageRepo,
      cookies: harness.cookieGateway,
      tabs: harness.tabGateway,
      now: () => (clock += 1000),
      createId: (prefix) => `${prefix}_${String(++idSeq)}`,
    });

    const initial = await orchestrator.getPopupState();
    expect(initial.status).toBe('ready');
    if (initial.status !== 'ready') return;

    // Group youtube.com and google.com together
    await orchestrator.addDomain(initial.group.id, 'google.com');

    // Default saveSession captures only active page domain cookies and active tab storage
    const savedA = await orchestrator.saveSession('Akun Musik A');
    expect(savedA.profile.cookies).toHaveLength(1);
    expect(savedA.profile.cookies[0]?.domain).toBe('.youtube.com');
    expect(Object.keys(savedA.profile.storageByOrigin)).toEqual(['https://music.youtube.com']);

    // Default cleanSession removes only youtube.com cookies and clears only active tab
    harness.reloadedTabIds = [];
    const cleaned = await orchestrator.cleanSession();
    expect(cleaned.result.scope).toBe('active-page');
    expect(cleaned.result.removedCookies).toBe(1);
    expect(cleaned.result.clearedTabs).toBe(1);
    expect(harness.reloadedTabIds).toEqual([10]);
    expect(harness.cookieJar.map((c) => c.domain)).toEqual(['.google.com']);
    expect(harness.tabStorage.get(10)?.localStorage).toEqual({});
    expect(harness.tabStorage.get(11)?.localStorage['account']).toBe('yt-main-untouched');
    expect(harness.tabStorage.get(12)?.localStorage['mailUser']).toBe('gmail-untouched');

    // Simulate logging into Account B on youtube.com while google.com stays untouched
    harness.cookieJar.push(makeCookie({ name: 'SAPISID', value: 'yt-B', domain: '.youtube.com' }));
    harness.tabStorage.set(10, {
      localStorage: { account: 'yt-music-B' },
      sessionStorage: { queue: 'B' },
    });
    const savedGroupB = await orchestrator.saveSession('Akun Grup B', undefined, 'group');
    expect(savedGroupB.profile.cookies).toHaveLength(2);

    // Default switchProfile back to Account A only touches youtube.com cookies and reloads ONLY active tab 10
    harness.reloadedTabIds = [];
    const switched = await orchestrator.switchProfile(savedA.profile.id);
    expect(switched.result.scope).toBe('active-page');
    expect(switched.result.restoredCookies).toBe(1);
    expect(switched.result.reloadedTabs).toBe(1);
    expect(harness.reloadedTabIds).toEqual([10]);
    expect(harness.cookieJar.find((c) => c.domain === '.youtube.com')?.value).toBe('yt-A');
    expect(harness.cookieJar.find((c) => c.domain === '.google.com')?.value).toBe('google-keep');
    expect(harness.tabStorage.get(10)?.localStorage['account']).toBe('yt-music-A');
    expect(harness.tabStorage.get(11)?.localStorage['account']).toBe('yt-main-untouched');
    expect(harness.tabStorage.get(12)?.localStorage['mailUser']).toBe('gmail-untouched');

    // Switching in active-page mode to a profile that also stored google.com cookies still ignores google.com
    harness.cookieJar = [
      makeCookie({ name: 'SAPISID', value: 'yt-A', domain: '.youtube.com' }),
      makeCookie({ name: 'SID', value: 'google-live-different', domain: '.google.com' }),
    ];
    harness.reloadedTabIds = [];
    const switchedScoped = await orchestrator.switchProfile(savedGroupB.profile.id);
    expect(switchedScoped.result.restoredCookies).toBe(1);
    expect(switchedScoped.result.reloadedTabs).toBe(1);
    expect(harness.cookieJar.find((c) => c.domain === '.youtube.com')?.value).toBe('yt-B');
    expect(harness.cookieJar.find((c) => c.domain === '.google.com')?.value).toBe(
      'google-live-different',
    );
  });

  it('should support explicit group scope across grouped domains and reload all matching tabs', async () => {
    const harness = new InMemoryHarness();
    harness.tabs = [
      { id: 10, url: 'https://act.hoyolab.com/ys/event/signin', cookieStoreId: '0' },
      { id: 11, url: 'https://www.hoyolab.com/home', cookieStoreId: '0' },
      { id: 12, url: 'https://github.com/', cookieStoreId: '0' },
    ];
    harness.activeTabId = 10;
    harness.cookieJar = [
      makeCookie({ name: 'ltoken_v2', value: 'token-A', domain: '.hoyolab.com' }),
      makeCookie({ name: 'cookie_token_v2', value: 'hoyo-A', domain: '.hoyoverse.com' }),
      makeCookie({
        name: 'host_only_a',
        value: 'host-A',
        domain: 'act.hoyolab.com',
        hostOnly: true,
      }),
    ];
    harness.tabStorage.set(10, {
      localStorage: { uid: 'A-act' },
      sessionStorage: { s: 'A' },
    });
    harness.tabStorage.set(11, {
      localStorage: { uid: 'A-www' },
      sessionStorage: {},
    });

    let idSeq = 0;
    let clock = 1000;
    const orchestrator = new SessionOrchestrator({
      storage: harness.storageRepo,
      cookies: harness.cookieGateway,
      tabs: harness.tabGateway,
      now: () => (clock += 1000),
      createId: (prefix) => `${prefix}_${String(++idSeq)}`,
    });

    const initial = await orchestrator.getPopupState();
    expect(initial.status).toBe('ready');
    if (initial.status !== 'ready') return;

    const grouped = await orchestrator.addDomain(initial.group.id, 'hoyoverse.com');
    expect(grouped.status).toBe('ready');
    if (grouped.status !== 'ready') return;
    expect(grouped.group.domains).toEqual(['hoyolab.com', 'hoyoverse.com']);

    // Save Account A with explicit group scope
    const savedA = await orchestrator.saveSession('Akun A', undefined, 'group');
    expect(savedA.profile.cookies).toHaveLength(3);
    expect(Object.keys(savedA.profile.storageByOrigin)).toEqual([
      'https://www.hoyolab.com',
      'https://act.hoyolab.com',
    ]);

    // Clean Session with explicit group scope
    harness.reloadedTabIds = [];
    const cleaned = await orchestrator.cleanSession('group');
    expect(cleaned.result.scope).toBe('group');
    expect(cleaned.result.removedCookies).toBe(3);
    expect(cleaned.result.clearedTabs).toBe(2);
    expect(harness.cookieJar).toHaveLength(0);
    expect(harness.reloadedTabIds).toEqual([10]);
    expect(harness.storageData.profiles[savedA.profile.id]).toBeDefined();

    // Simulate logging into Account B and saving
    harness.cookieJar = [
      makeCookie({ name: 'ltoken_v2', value: 'token-B', domain: '.hoyolab.com' }),
      makeCookie({ name: 'cookie_token_v2', value: 'hoyo-B', domain: '.hoyoverse.com' }),
    ];
    harness.tabStorage.set(10, {
      localStorage: { uid: 'B-act' },
      sessionStorage: { s: 'B' },
    });
    const savedB = await orchestrator.saveSession('Akun B', undefined, 'group');
    expect(savedB.profile.label).toBe('Akun B');

    // Switch back to Account A with explicit group scope -> reloads BOTH hoyolab tabs (not github)
    harness.reloadedTabIds = [];
    const switched = await orchestrator.switchProfile(savedA.profile.id, 'group');
    expect(switched.result.scope).toBe('group');
    expect(switched.result.profileLabel).toBe('Akun A');
    expect(switched.result.restoredCookies).toBe(3);
    expect(switched.result.reloadedTabs).toBe(2);
    expect(harness.reloadedTabIds.sort()).toEqual([10, 11]);
    expect(harness.cookieJar.find((c) => c.name === 'ltoken_v2')?.value).toBe('token-A');
    expect(harness.tabStorage.get(10)?.localStorage['uid']).toBe('A-act');
    expect(harness.tabStorage.get(11)?.localStorage['uid']).toBe('A-www');

    // Rename & Delete Account B
    const afterRename = await orchestrator.renameProfile(savedB.profile.id, 'Alt HoYo');
    expect(afterRename.status).toBe('ready');
    if (afterRename.status !== 'ready') return;
    expect(afterRename.profiles.find((p) => p.id === savedB.profile.id)?.label).toBe('Alt HoYo');

    const afterDelete = await orchestrator.deleteProfile(savedB.profile.id);
    expect(afterDelete.status).toBe('ready');
    if (afterDelete.status !== 'ready') return;
    expect(afterDelete.profiles).toHaveLength(1);

    // Overwrite existing profile A and remove secondary domain
    const overwritten = await orchestrator.saveSession('Akun A Updated', savedA.profile.id);
    expect(overwritten.profile.id).toBe(savedA.profile.id);
    const afterRemoveDomain = await orchestrator.removeDomain(grouped.group.id, 'hoyoverse.com');
    expect(afterRemoveDomain.status).toBe('ready');
    if (afterRemoveDomain.status !== 'ready') return;
    expect(afterRemoveDomain.group.domains).toEqual(['hoyolab.com']);
  });

  it('should handle missing active tab and unknown profile switch gracefully', async () => {
    const harness = new InMemoryHarness();
    const orchestrator = new SessionOrchestrator({
      storage: harness.storageRepo,
      cookies: harness.cookieGateway,
      tabs: harness.tabGateway,
    });

    const state = await orchestrator.getPopupState();
    expect(state.status).toBe('unsupported');

    await expect(orchestrator.cleanSession()).rejects.toThrow('Tab aktif tidak ditemukan.');

    harness.tabs = [{ id: 1, url: 'https://example.com/' }];
    harness.activeTabId = 1;
    await expect(orchestrator.switchProfile('nonexistent')).rejects.toThrow(
      'Profil akun tidak ditemukan.',
    );
  });
});
