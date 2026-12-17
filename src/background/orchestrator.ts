import { decryptBackup, encryptBackup } from '../core/backup-crypto.js';
import { ACTIVE_BADGE_COLOR, formatBadgeText } from '../core/badge.js';
import { extractSiteContext } from '../core/domain.js';
import { SessionSwitcherError } from '../core/errors.js';
import {
  addDomainToGroup,
  deleteProfile,
  ensureGroupForDomain,
  findGroupByDomain,
  getNextProfileId,
  getProfilesForGroup,
  mergeImportedStorageData,
  removeDomainFromGroup,
  renameProfile,
  setActiveProfile,
  upsertProfile,
} from '../core/storage-model.js';
import type {
  CleanResult,
  DomainGroup,
  EncryptedBackupEnvelope,
  ExtensionStorageData,
  ImportMode,
  ImportResult,
  OriginStorageSnapshot,
  PopupState,
  SessionProfile,
  SwitchResult,
} from '../core/types.js';
import type {
  BadgeGateway,
  BrowserTabInfo,
  CookieGateway,
  StorageRepository,
  TabGateway,
} from './ports.js';

export interface OrchestratorDependencies {
  readonly storage: StorageRepository;
  readonly cookies: CookieGateway;
  readonly tabs: TabGateway;
  readonly badges?: BadgeGateway;
  readonly now?: () => number;
  readonly createId?: (prefix: string) => string;
  readonly pbkdf2Iterations?: number;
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
  private readonly badges: BadgeGateway | undefined;
  private readonly now: () => number;
  private readonly createId: (prefix: string) => string;
  private readonly pbkdf2Iterations: number | undefined;

  constructor(deps: OrchestratorDependencies) {
    this.storage = deps.storage;
    this.cookies = deps.cookies;
    this.tabs = deps.tabs;
    this.badges = deps.badges;
    this.now = deps.now ?? (() => Date.now());
    this.createId = deps.createId ?? defaultCreateId;
    this.pbkdf2Iterations = deps.pbkdf2Iterations;
  }

  private async requireActiveTab(): Promise<BrowserTabInfo> {
    const activeTab = await this.tabs.getActiveTab();
    if (!activeTab) {
      throw new SessionSwitcherError('TAB_NOT_FOUND', 'Tab aktif tidak ditemukan.');
    }
    return activeTab;
  }

  private async captureGroupStorage(
    group: DomainGroup,
    activeTab: BrowserTabInfo,
  ): Promise<Record<string, OriginStorageSnapshot>> {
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
    return storageByOrigin;
  }

  private async applyBadgeForTab(
    tabId: number,
    url: string | undefined,
    data: ExtensionStorageData,
  ): Promise<void> {
    if (!this.badges) {
      return;
    }

    let rootDomain: string;
    try {
      rootDomain = extractSiteContext(url).rootDomain;
    } catch {
      await this.badges.clearTabBadge(tabId);
      return;
    }

    const group = findGroupByDomain(data, rootDomain);
    const activeProfile = group?.activeProfileId ? data.profiles[group.activeProfileId] : undefined;

    if (!activeProfile) {
      await this.badges.clearTabBadge(tabId);
      return;
    }

    const badgeText = formatBadgeText(activeProfile.label);
    if (!badgeText) {
      await this.badges.clearTabBadge(tabId);
      return;
    }

    await this.badges.setTabBadge(tabId, badgeText, ACTIVE_BADGE_COLOR);
  }

  public async syncBadgeForTab(tabId: number, url?: string): Promise<void> {
    if (!this.badges) {
      return;
    }
    const data = await this.storage.load();
    await this.applyBadgeForTab(tabId, url, data);
  }

  public async syncAllTabBadges(dataOverride?: ExtensionStorageData): Promise<void> {
    if (!this.badges) {
      return;
    }
    const data = dataOverride ?? (await this.storage.load());
    const allTabs = await this.tabs.listAllTabs();
    await Promise.all(allTabs.map((tab) => this.applyBadgeForTab(tab.id, tab.url, data)));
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
        await this.badges?.clearTabBadge(activeTab.id);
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

    await this.applyBadgeForTab(activeTab.id, activeTab.url, ensured.data);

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
    const storageByOrigin = await this.captureGroupStorage(group, activeTab);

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
    await this.syncAllTabBadges(saved.data);
    const state = await this.getPopupState();
    return { profile: saved.profile, state };
  }

  public async switchProfile(profileId: string): Promise<{
    readonly result: SwitchResult;
    readonly state: PopupState;
  }> {
    const activeTab = await this.requireActiveTab();
    let data = await this.storage.load();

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

    // Auto-save current active profile before switching to handle server-side token rotation.
    // Empty-session guard: skip auto-save when 0 cookies are present so logged-out state never clobbers a saved profile.
    let autoSavedProfileLabel: string | undefined;
    const previousActive =
      group.activeProfileId && group.activeProfileId !== profile.id
        ? data.profiles[group.activeProfileId]
        : undefined;

    if (previousActive && currentCookies.length > 0) {
      const currentStorage = await this.captureGroupStorage(group, activeTab);
      const autoSaved = upsertProfile(data, {
        groupId: group.id,
        label: previousActive.label,
        cookies: currentCookies,
        storageByOrigin: currentStorage,
        now: this.now(),
        overwriteProfileId: previousActive.id,
        createId: () => this.createId('prof'),
      });
      data = autoSaved.data;
      autoSavedProfileLabel = previousActive.label;
    }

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
    await this.syncAllTabBadges(updatedData);

    const state = await this.getPopupState();
    const result: SwitchResult = {
      profileLabel: profile.label,
      restoredCookies: setSummary.restored,
      failedCookies: setSummary.failed,
      reloadedTabs,
      ...(autoSavedProfileLabel !== undefined ? { autoSavedProfileLabel } : {}),
    };
    return { result, state };
  }

  public async cycleNextProfile(): Promise<{
    readonly result: SwitchResult;
    readonly state: PopupState;
  }> {
    const activeTab = await this.requireActiveTab();
    const site = extractSiteContext(activeTab.url);
    const data = await this.storage.load();
    const group = findGroupByDomain(data, site.rootDomain);
    if (!group) {
      throw new SessionSwitcherError(
        'NO_SWITCH_TARGET',
        'Belum ada profil tersimpan pada domain ini.',
      );
    }

    const nextProfileId = getNextProfileId(data, group.id);
    if (!nextProfileId) {
      throw new SessionSwitcherError(
        'NO_SWITCH_TARGET',
        'Tidak ada profil lain untuk diganti pada domain ini.',
      );
    }

    return this.switchProfile(nextProfileId);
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
    await this.syncAllTabBadges(updatedData);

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
    await this.syncAllTabBadges(updated);
    return this.getPopupState();
  }

  public async removeDomain(groupId: string, domain: string): Promise<PopupState> {
    const data = await this.storage.load();
    const updated = removeDomainFromGroup(data, groupId, domain);
    await this.storage.save(updated);
    await this.syncAllTabBadges(updated);
    return this.getPopupState();
  }

  public async renameProfile(profileId: string, label: string): Promise<PopupState> {
    const data = await this.storage.load();
    const updated = renameProfile(data, profileId, label);
    await this.storage.save(updated);
    await this.syncAllTabBadges(updated);
    return this.getPopupState();
  }

  public async deleteProfile(profileId: string): Promise<PopupState> {
    const data = await this.storage.load();
    const updated = deleteProfile(data, profileId);
    await this.storage.save(updated);
    await this.syncAllTabBadges(updated);
    return this.getPopupState();
  }

  public async exportBackup(passphrase: string): Promise<{
    readonly envelope: EncryptedBackupEnvelope;
    readonly filename: string;
  }> {
    const data = await this.storage.load();
    const timestamp = this.now();
    const envelope = await encryptBackup(data, passphrase, {
      now: timestamp,
      ...(this.pbkdf2Iterations !== undefined ? { iterations: this.pbkdf2Iterations } : {}),
    });
    const dateStamp = new Date(timestamp).toISOString().slice(0, 10);
    return {
      envelope,
      filename: `session-switcher-backup-${dateStamp}.json`,
    };
  }

  public async importBackup(
    rawJson: string,
    passphrase: string,
    mode: ImportMode,
  ): Promise<{ readonly result: ImportResult; readonly state: PopupState }> {
    let parsed: unknown;
    try {
      parsed = JSON.parse(rawJson) as unknown;
    } catch (error) {
      throw new SessionSwitcherError(
        'INVALID_BACKUP_FORMAT',
        'File cadangan bukan JSON yang valid.',
        { cause: error },
      );
    }

    const decrypted = await decryptBackup(parsed, passphrase);
    const current = await this.storage.load();
    const merged = mergeImportedStorageData(current, decrypted, mode);
    await this.storage.save(merged);
    await this.syncAllTabBadges(merged);

    const state = await this.getPopupState();
    return {
      result: {
        mode,
        groupCount: Object.keys(merged.domainGroups).length,
        profileCount: Object.keys(merged.profiles).length,
      },
      state,
    };
  }
}
