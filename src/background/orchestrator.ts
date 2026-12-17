import { extractSiteContext } from '../core/domain.js';
import { SessionSwitcherError } from '../core/errors.js';
import {
  addDomainToGroup,
  deleteProfile,
  ensureGroupForDomain,
  getProfilesForGroup,
  removeDomainFromGroup,
  renameProfile,
  setActiveProfile,
  upsertProfile,
} from '../core/storage-model.js';
import type {
  CleanResult,
  OriginStorageSnapshot,
  PopupState,
  SessionProfile,
  SwitchResult,
} from '../core/types.js';
import type { BrowserTabInfo, CookieGateway, StorageRepository, TabGateway } from './ports.js';

export interface OrchestratorDependencies {
  readonly storage: StorageRepository;
  readonly cookies: CookieGateway;
  readonly tabs: TabGateway;
  readonly now?: () => number;
  readonly createId?: (prefix: string) => string;
}

function defaultCreateId(prefix: string): string {
  return `${prefix}_${crypto.randomUUID().slice(0, 8)}`;
}

function extractOriginSafely(url: string | undefined): string | null {
  if (!url) {
    return null;
  }
  try {
    return new URL(url).origin;
  } catch {
    return null;
  }
}

export class SessionOrchestrator {
  private readonly storage: StorageRepository;
  private readonly cookies: CookieGateway;
  private readonly tabs: TabGateway;
  private readonly now: () => number;
  private readonly createId: (prefix: string) => string;

  constructor(deps: OrchestratorDependencies) {
    this.storage = deps.storage;
    this.cookies = deps.cookies;
    this.tabs = deps.tabs;
    this.now = deps.now ?? (() => Date.now());
    this.createId = deps.createId ?? defaultCreateId;
  }

  private async requireActiveTab(): Promise<BrowserTabInfo> {
    const activeTab = await this.tabs.getActiveTab();
    if (!activeTab) {
      throw new SessionSwitcherError('TAB_NOT_FOUND', 'Tab aktif tidak ditemukan.');
    }
    return activeTab;
  }

  public async getPopupState(): Promise<PopupState> {
    const activeTab = await this.tabs.getActiveTab();
    if (!activeTab) {
      return {
        status: 'unsupported',
        reason: 'Tidak ada tab browser aktif yang dapat dibaca.',
      };
    }

    let site;
    try {
      site = extractSiteContext(activeTab.url);
    } catch (error) {
      if (error instanceof SessionSwitcherError && error.code === 'UNSUPPORTED_URL') {
        return {
          status: 'unsupported',
          reason: error.message,
        };
      }
      throw error;
    }

    const data = await this.storage.load();
    const ensured = ensureGroupForDomain(data, site.rootDomain, () => this.createId('grp'));
    if (ensured.created) {
      await this.storage.save(ensured.data);
    }

    return {
      status: 'ready',
      tabId: activeTab.id,
      site,
      group: ensured.group,
      profiles: getProfilesForGroup(ensured.data, ensured.group),
    };
  }

  public async saveSession(
    label: string,
    overwriteProfileId?: string,
  ): Promise<{ readonly profile: SessionProfile; readonly state: PopupState }> {
    const activeTab = await this.requireActiveTab();
    const site = extractSiteContext(activeTab.url);

    let data = await this.storage.load();
    const ensured = ensureGroupForDomain(data, site.rootDomain, () => this.createId('grp'));
    data = ensured.data;
    const group = ensured.group;

    const cookies = await this.cookies.getAllForDomains(group.domains, activeTab.cookieStoreId);

    // Capture storage from all matching open tabs in the group; active tab wins if same origin.
    const matchingTabs = await this.tabs.findMatchingTabs(group.domains, activeTab.cookieStoreId);
    const orderedTabs = [...matchingTabs.filter((tab) => tab.id !== activeTab.id), activeTab];

    const storageByOrigin: Record<string, OriginStorageSnapshot> = {};
    for (const tab of orderedTabs) {
      const origin = extractOriginSafely(tab.url);
      if (!origin) {
        continue;
      }
      const snapshot = await this.tabs.captureTabStorage(tab.id);
      if (snapshot) {
        storageByOrigin[origin] = snapshot;
      }
    }

    const saved = upsertProfile(data, {
      groupId: group.id,
      label,
      cookies,
      storageByOrigin,
      now: this.now(),
      ...(overwriteProfileId !== undefined ? { overwriteProfileId } : {}),
      createId: () => this.createId('prof'),
    });

    await this.storage.save(saved.data);
    const state = await this.getPopupState();
    return { profile: saved.profile, state };
  }

  public async switchProfile(profileId: string): Promise<{
    readonly result: SwitchResult;
    readonly state: PopupState;
  }> {
    const activeTab = await this.requireActiveTab();
    const data = await this.storage.load();

    const profile = data.profiles[profileId];
    if (!profile) {
      throw new SessionSwitcherError('PROFILE_NOT_FOUND', 'Profil akun tidak ditemukan.');
    }

    const group = data.domainGroups[profile.groupId];
    if (!group) {
      throw new SessionSwitcherError('GROUP_NOT_FOUND', 'Grup domain profil tidak ditemukan.');
    }

    const currentCookies = await this.cookies.getAllForDomains(
      group.domains,
      activeTab.cookieStoreId,
    );
    await this.cookies.removeCookies(currentCookies, activeTab.cookieStoreId);

    const setSummary = await this.cookies.setCookies(profile.cookies, activeTab.cookieStoreId);

    const matchingTabs = await this.tabs.findMatchingTabs(group.domains, activeTab.cookieStoreId);
    let reloadedTabs = 0;

    await Promise.all(
      matchingTabs.map(async (tab) => {
        const origin = extractOriginSafely(tab.url);
        const snapshot = origin ? profile.storageByOrigin[origin] : undefined;
        if (snapshot) {
          await this.tabs.restoreTabStorage(tab.id, snapshot);
        } else {
          await this.tabs.clearTabStorage(tab.id);
        }
        const reloaded = await this.tabs.reloadTab(tab.id);
        if (reloaded) {
          reloadedTabs += 1;
        }
      }),
    );

    const updatedData = setActiveProfile(data, group.id, profile.id);
    await this.storage.save(updatedData);

    const state = await this.getPopupState();
    return {
      result: {
        profileLabel: profile.label,
        restoredCookies: setSummary.restored,
        failedCookies: setSummary.failed,
        reloadedTabs,
      },
      state,
    };
  }

  public async cleanSession(): Promise<{
    readonly result: CleanResult;
    readonly state: PopupState;
  }> {
    const activeTab = await this.requireActiveTab();
    const site = extractSiteContext(activeTab.url);

    let data = await this.storage.load();
    const ensured = ensureGroupForDomain(data, site.rootDomain, () => this.createId('grp'));
    data = ensured.data;
    const group = ensured.group;

    const currentCookies = await this.cookies.getAllForDomains(
      group.domains,
      activeTab.cookieStoreId,
    );
    const removedCookies = await this.cookies.removeCookies(
      currentCookies,
      activeTab.cookieStoreId,
    );

    const matchingTabs = await this.tabs.findMatchingTabs(group.domains, activeTab.cookieStoreId);
    let clearedTabs = 0;
    await Promise.all(
      matchingTabs.map(async (tab) => {
        const cleared = await this.tabs.clearTabStorage(tab.id);
        if (cleared) {
          clearedTabs += 1;
        }
      }),
    );

    await this.tabs.reloadTab(activeTab.id);

    const updatedData = setActiveProfile(data, group.id, null);
    await this.storage.save(updatedData);

    const state = await this.getPopupState();
    return {
      result: {
        removedCookies,
        clearedTabs,
      },
      state,
    };
  }

  public async addDomain(groupId: string, domain: string): Promise<PopupState> {
    const data = await this.storage.load();
    const updated = addDomainToGroup(data, groupId, domain);
    await this.storage.save(updated);
    return this.getPopupState();
  }

  public async removeDomain(groupId: string, domain: string): Promise<PopupState> {
    const data = await this.storage.load();
    const updated = removeDomainFromGroup(data, groupId, domain);
    await this.storage.save(updated);
    return this.getPopupState();
  }

  public async renameProfile(profileId: string, label: string): Promise<PopupState> {
    const data = await this.storage.load();
    const updated = renameProfile(data, profileId, label);
    await this.storage.save(updated);
    return this.getPopupState();
  }

  public async deleteProfile(profileId: string): Promise<PopupState> {
    const data = await this.storage.load();
    const updated = deleteProfile(data, profileId);
    await this.storage.save(updated);
    return this.getPopupState();
  }
}
