import { describe, expect, it } from 'vitest';
import { SessionOrchestrator } from '../../src/background/orchestrator.js';
import type {
  BadgeGateway,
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
  public badges = new Map<number, string>();

  public readonly badgeGateway: BadgeGateway = {
    setTabBadge: (tabId, text) => {
      this.badges.set(tabId, text);
      return Promise.resolve();
    },
    clearTabBadge: (tabId) => {
      this.badges.delete(tabId);
      return Promise.resolve();
    },
  };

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
    listAllTabs: () => Promise.resolve([...this.tabs]),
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
  it('should return unsupported state on internal browser URLs without crashing (AC #5)', async () => {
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

  it('should save 2 HoYoLAB accounts across grouped domains, clean session safely, and switch while reloading all matching tabs (AC #1, #2, #3)', async () => {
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

    // F-01: open popup -> auto-creates hoyolab.com group
    const initial = await orchestrator.getPopupState();
    expect(initial.status).toBe('ready');
    if (initial.status !== 'ready') return;

    // F-05: link hoyoverse.com to hoyolab.com group
    const grouped = await orchestrator.addDomain(initial.group.id, 'hoyoverse.com');
    expect(grouped.status).toBe('ready');
    if (grouped.status !== 'ready') return;
    expect(grouped.group.domains).toEqual(['hoyolab.com', 'hoyoverse.com']);

    // F-02: save Account A
    const savedA = await orchestrator.saveSession('Akun A');
    expect(savedA.profile.cookies).toHaveLength(3);
    expect(Object.keys(savedA.profile.storageByOrigin)).toEqual([
      'https://www.hoyolab.com',
      'https://act.hoyolab.com',
    ]);

    // F-04: Clean Session clears local cookies & storage without deleting Account A
    harness.reloadedTabIds = [];
    const cleaned = await orchestrator.cleanSession();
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
    const savedB = await orchestrator.saveSession('Akun B');
    expect(savedB.profile.label).toBe('Akun B');

    // F-03: Switch back to Account A -> restores cookies & storage, reloads BOTH hoyolab tabs (not github)
    harness.reloadedTabIds = [];
    const switched = await orchestrator.switchProfile(savedA.profile.id);
    expect(switched.result.profileLabel).toBe('Akun A');
    expect(switched.result.restoredCookies).toBe(3);
    expect(switched.result.reloadedTabs).toBe(2);
    expect(harness.reloadedTabIds.sort()).toEqual([10, 11]);
    expect(harness.cookieJar.find((c) => c.name === 'ltoken_v2')?.value).toBe('token-A');
    expect(harness.tabStorage.get(10)?.localStorage['uid']).toBe('A-act');
    expect(harness.tabStorage.get(11)?.localStorage['uid']).toBe('A-www');

    // F-06: Rename & Delete Account B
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

  it('should auto-save active profile before switching unless cookies are empty (empty-session guard)', async () => {
    const harness = new InMemoryHarness();
    harness.tabs = [{ id: 10, url: 'https://act.hoyolab.com/', cookieStoreId: '0' }];
    harness.activeTabId = 10;
    harness.cookieJar = [makeCookie({ value: 'token-A-v1' })];
    harness.tabStorage.set(10, { localStorage: { step: '1' }, sessionStorage: {} });

    let seq = 0;
    let clock = 1000;
    const orchestrator = new SessionOrchestrator({
      storage: harness.storageRepo,
      cookies: harness.cookieGateway,
      tabs: harness.tabGateway,
      badges: harness.badgeGateway,
      now: () => (clock += 1000),
      createId: (prefix) => `${prefix}_${String(++seq)}`,
    });

    const profA = (await orchestrator.saveSession('Akun A')).profile;
    expect(harness.badges.get(10)).toBe('AA');

    // Simulate server rotating token A -> v2 and updating localStorage while Akun A is active
    harness.cookieJar = [makeCookie({ value: 'token-B' })];
    const profB = (await orchestrator.saveSession('Akun B')).profile;
    expect(harness.badges.get(10)).toBe('AB');

    // Switch to A, then simulate token rotation on A -> v2 before switching back to B
    await orchestrator.switchProfile(profA.id);
    harness.cookieJar = [makeCookie({ value: 'token-A-rotated-v2' })];
    harness.tabStorage.set(10, { localStorage: { step: '2' }, sessionStorage: {} });

    const switchedToB = await orchestrator.switchProfile(profB.id);
    expect(switchedToB.result.autoSavedProfileLabel).toBe('Akun A');
    expect(harness.storageData.profiles[profA.id]?.cookies[0]?.value).toBe('token-A-rotated-v2');
    expect(
      harness.storageData.profiles[profA.id]?.storageByOrigin['https://act.hoyolab.com']
        ?.localStorage['step'],
    ).toBe('2');

    // Empty-session guard: if cookies are empty when switching away from B, B must NOT be overwritten
    harness.cookieJar = [];
    const switchedToA = await orchestrator.switchProfile(profA.id);
    expect(switchedToA.result.autoSavedProfileLabel).toBeUndefined();
    expect(harness.storageData.profiles[profB.id]?.cookies[0]?.value).toBe('token-B');
  });

  it('should cycle profiles stably via shortcut and sync badges + encrypted backup round-trip', async () => {
    const harness = new InMemoryHarness();
    harness.tabs = [
      { id: 10, url: 'https://act.hoyolab.com/', cookieStoreId: '0' },
      { id: 20, url: 'https://github.com/', cookieStoreId: '0' },
    ];
    harness.activeTabId = 10;
    harness.cookieJar = [makeCookie({ value: 'tok-1' })];

    let seq = 0;
    let clock = 1765935300000;
    const orchestrator = new SessionOrchestrator({
      storage: harness.storageRepo,
      cookies: harness.cookieGateway,
      tabs: harness.tabGateway,
      badges: harness.badgeGateway,
      now: () => (clock += 1000),
      createId: (prefix) => `${prefix}_${String(++seq)}`,
      pbkdf2Iterations: 10_000,
    });

    await orchestrator.saveSession('Akun A');
    await orchestrator.saveSession('Akun B');
    await orchestrator.saveSession('Akun C');
    // Active is Akun C -> cycle order must be A -> B -> C
    expect((await orchestrator.cycleNextProfile()).result.profileLabel).toBe('Akun A');
    expect(harness.badges.get(10)).toBe('AA');
    expect(harness.badges.has(20)).toBe(false);

    expect((await orchestrator.cycleNextProfile()).result.profileLabel).toBe('Akun B');
    expect((await orchestrator.cycleNextProfile()).result.profileLabel).toBe('Akun C');
    expect(harness.badges.get(10)).toBe('AC');

    // Export encrypted backup, wipe storage, then import back
    const exported = await orchestrator.exportBackup('my-secret-pass');
    expect(exported.filename).toMatch(/^session-switcher-backup-\d{4}-\d{2}-\d{2}\.json$/);

    harness.storageData = createEmptyStorageData();
    const imported = await orchestrator.importBackup(
      JSON.stringify(exported.envelope),
      'my-secret-pass',
      'replace',
    );
    expect(imported.result.profileCount).toBe(3);
    expect(imported.result.groupCount).toBe(1);
    expect(harness.badges.get(10)).toBe('AC');

    // Sync badge on unsupported URL clears it
    await orchestrator.syncBadgeForTab(10, 'brave://extensions');
    expect(harness.badges.has(10)).toBe(false);
  });
});
