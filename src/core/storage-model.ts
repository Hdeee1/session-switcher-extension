import { normalizeDomainInput } from './domain.js';
import { SessionSwitcherError } from './errors.js';
import type {
  DomainGroup,
  ExtensionStorageData,
  ImportMode,
  OriginStorageSnapshot,
  ProfileSummary,
  SessionProfile,
  StoredCookie,
} from './types.js';

export function createEmptyStorageData(): ExtensionStorageData {
  return {
    domainGroups: {},
    profiles: {},
  };
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}

function isStringRecord(value: unknown): value is Record<string, string> {
  if (!isRecord(value)) {
    return false;
  }
  return Object.values(value).every((entry) => typeof entry === 'string');
}

function isStoredCookie(value: unknown): value is StoredCookie {
  if (!isRecord(value)) {
    return false;
  }
  return (
    typeof value['name'] === 'string' &&
    typeof value['value'] === 'string' &&
    typeof value['domain'] === 'string' &&
    typeof value['hostOnly'] === 'boolean' &&
    typeof value['path'] === 'string' &&
    typeof value['secure'] === 'boolean' &&
    typeof value['httpOnly'] === 'boolean' &&
    typeof value['sameSite'] === 'string' &&
    typeof value['session'] === 'boolean'
  );
}

function isOriginStorageSnapshot(value: unknown): value is OriginStorageSnapshot {
  if (!isRecord(value)) {
    return false;
  }
  return isStringRecord(value['localStorage']) && isStringRecord(value['sessionStorage']);
}

export function validateStorageData(raw: unknown): ExtensionStorageData {
  if (raw === undefined || raw === null) {
    return createEmptyStorageData();
  }
  if (!isRecord(raw)) {
    throw new SessionSwitcherError('STORAGE_CORRUPT', 'Data penyimpanan ekstensi tidak valid.');
  }

  const rawGroups = raw['domainGroups'];
  const rawProfiles = raw['profiles'];

  const domainGroups: Record<string, DomainGroup> = {};
  if (rawGroups !== undefined) {
    if (!isRecord(rawGroups)) {
      throw new SessionSwitcherError('STORAGE_CORRUPT', 'Struktur domainGroups rusak.');
    }
    for (const [key, value] of Object.entries(rawGroups)) {
      if (
        !isRecord(value) ||
        typeof value['id'] !== 'string' ||
        typeof value['name'] !== 'string' ||
        !Array.isArray(value['domains']) ||
        !value['domains'].every((d): d is string => typeof d === 'string') ||
        !(value['activeProfileId'] === null || typeof value['activeProfileId'] === 'string')
      ) {
        throw new SessionSwitcherError('STORAGE_CORRUPT', `Grup domain "${key}" tidak valid.`);
      }
      domainGroups[key] = {
        id: value['id'],
        name: value['name'],
        domains: value['domains'],
        activeProfileId: value['activeProfileId'],
      };
    }
  }

  const profiles: Record<string, SessionProfile> = {};
  if (rawProfiles !== undefined) {
    if (!isRecord(rawProfiles)) {
      throw new SessionSwitcherError('STORAGE_CORRUPT', 'Struktur profiles rusak.');
    }
    for (const [key, value] of Object.entries(rawProfiles)) {
      if (
        !isRecord(value) ||
        typeof value['id'] !== 'string' ||
        typeof value['groupId'] !== 'string' ||
        typeof value['label'] !== 'string' ||
        typeof value['updatedAt'] !== 'number' ||
        !Array.isArray(value['cookies']) ||
        !value['cookies'].every(isStoredCookie) ||
        !isRecord(value['storageByOrigin'])
      ) {
        throw new SessionSwitcherError('STORAGE_CORRUPT', `Profil "${key}" tidak valid.`);
      }
      const storageByOrigin: Record<string, OriginStorageSnapshot> = {};
      for (const [origin, snapshot] of Object.entries(value['storageByOrigin'])) {
        if (!isOriginStorageSnapshot(snapshot)) {
          throw new SessionSwitcherError(
            'STORAGE_CORRUPT',
            `Snapshot storage profil "${key}" pada origin "${origin}" tidak valid.`,
          );
        }
        storageByOrigin[origin] = snapshot;
      }
      profiles[key] = {
        id: value['id'],
        groupId: value['groupId'],
        label: value['label'],
        updatedAt: value['updatedAt'],
        cookies: value['cookies'],
        storageByOrigin,
      };
    }
  }

  return { domainGroups, profiles };
}

export function findGroupByDomain(
  data: ExtensionStorageData,
  rootDomain: string,
): DomainGroup | undefined {
  const normalized = rootDomain.toLowerCase();
  return Object.values(data.domainGroups).find((group) => group.domains.includes(normalized));
}

export function ensureGroupForDomain(
  data: ExtensionStorageData,
  rootDomain: string,
  createId: () => string,
): { readonly data: ExtensionStorageData; readonly group: DomainGroup; readonly created: boolean } {
  const normalized = rootDomain.toLowerCase();
  const existing = findGroupByDomain(data, normalized);
  if (existing) {
    return { data, group: existing, created: false };
  }

  const id = createId();
  const group: DomainGroup = {
    id,
    name: normalized,
    domains: [normalized],
    activeProfileId: null,
  };

  return {
    data: {
      ...data,
      domainGroups: {
        ...data.domainGroups,
        [id]: group,
      },
    },
    group,
    created: true,
  };
}

export function addDomainToGroup(
  data: ExtensionStorageData,
  groupId: string,
  rawDomain: string,
): ExtensionStorageData {
  const group = data.domainGroups[groupId];
  if (!group) {
    throw new SessionSwitcherError('GROUP_NOT_FOUND', 'Grup domain tidak ditemukan.');
  }

  const domain = normalizeDomainInput(rawDomain);
  if (group.domains.includes(domain)) {
    return data;
  }

  const conflictingGroup = findGroupByDomain(data, domain);
  if (conflictingGroup && conflictingGroup.id !== groupId) {
    throw new SessionSwitcherError(
      'DOMAIN_CONFLICT',
      `Domain "${domain}" sudah terdaftar di grup "${conflictingGroup.name}".`,
    );
  }

  return {
    ...data,
    domainGroups: {
      ...data.domainGroups,
      [groupId]: {
        ...group,
        domains: [...group.domains, domain],
      },
    },
  };
}

export function removeDomainFromGroup(
  data: ExtensionStorageData,
  groupId: string,
  domain: string,
): ExtensionStorageData {
  const group = data.domainGroups[groupId];
  if (!group) {
    throw new SessionSwitcherError('GROUP_NOT_FOUND', 'Grup domain tidak ditemukan.');
  }

  const normalized = domain.toLowerCase();
  if (!group.domains.includes(normalized)) {
    return data;
  }

  if (group.domains.length <= 1) {
    throw new SessionSwitcherError(
      'CANNOT_REMOVE_LAST_DOMAIN',
      'Grup harus memiliki minimal satu domain.',
    );
  }

  const remaining = group.domains.filter((item) => item !== normalized);
  const nextName = group.name === normalized ? (remaining[0] ?? group.name) : group.name;

  return {
    ...data,
    domainGroups: {
      ...data.domainGroups,
      [groupId]: {
        ...group,
        name: nextName,
        domains: remaining,
      },
    },
  };
}

function sanitizeLabel(label: string): string {
  const trimmed = label.trim();
  if (!trimmed) {
    throw new SessionSwitcherError('INVALID_LABEL', 'Nama profil tidak boleh kosong.');
  }
  if (trimmed.length > 60) {
    throw new SessionSwitcherError('INVALID_LABEL', 'Nama profil maksimal 60 karakter.');
  }
  return trimmed;
}

export interface UpsertProfileInput {
  readonly groupId: string;
  readonly label: string;
  readonly cookies: readonly StoredCookie[];
  readonly storageByOrigin: Readonly<Record<string, OriginStorageSnapshot>>;
  readonly now: number;
  readonly overwriteProfileId?: string;
  readonly createId: () => string;
}

export function upsertProfile(
  data: ExtensionStorageData,
  input: UpsertProfileInput,
): { readonly data: ExtensionStorageData; readonly profile: SessionProfile } {
  const group = data.domainGroups[input.groupId];
  if (!group) {
    throw new SessionSwitcherError('GROUP_NOT_FOUND', 'Grup domain tidak ditemukan.');
  }

  const label = sanitizeLabel(input.label);

  let targetId: string;
  let mergedStorage: Record<string, OriginStorageSnapshot>;

  if (input.overwriteProfileId) {
    const existing = data.profiles[input.overwriteProfileId];
    if (!existing || existing.groupId !== input.groupId) {
      throw new SessionSwitcherError(
        'PROFILE_NOT_FOUND',
        'Profil yang akan diperbarui tidak ditemukan di grup ini.',
      );
    }
    targetId = existing.id;
    // Merge per origin so snapshots captured on other subdomains in the same group are preserved.
    mergedStorage = {
      ...existing.storageByOrigin,
      ...input.storageByOrigin,
    };
  } else {
    targetId = input.createId();
    mergedStorage = { ...input.storageByOrigin };
  }

  const profile: SessionProfile = {
    id: targetId,
    groupId: input.groupId,
    label,
    updatedAt: input.now,
    cookies: input.cookies,
    storageByOrigin: mergedStorage,
  };

  return {
    data: {
      domainGroups: {
        ...data.domainGroups,
        [input.groupId]: {
          ...group,
          activeProfileId: profile.id,
        },
      },
      profiles: {
        ...data.profiles,
        [profile.id]: profile,
      },
    },
    profile,
  };
}

export function renameProfile(
  data: ExtensionStorageData,
  profileId: string,
  newLabel: string,
): ExtensionStorageData {
  const existing = data.profiles[profileId];
  if (!existing) {
    throw new SessionSwitcherError('PROFILE_NOT_FOUND', 'Profil tidak ditemukan.');
  }

  const label = sanitizeLabel(newLabel);
  return {
    ...data,
    profiles: {
      ...data.profiles,
      [profileId]: {
        ...existing,
        label,
      },
    },
  };
}

export function deleteProfile(data: ExtensionStorageData, profileId: string): ExtensionStorageData {
  const existing = data.profiles[profileId];
  if (!existing) {
    throw new SessionSwitcherError('PROFILE_NOT_FOUND', 'Profil tidak ditemukan.');
  }

  const nextProfiles: Record<string, SessionProfile> = {};
  for (const [id, profile] of Object.entries(data.profiles)) {
    if (id !== profileId) {
      nextProfiles[id] = profile;
    }
  }

  const group = data.domainGroups[existing.groupId];
  const nextGroups: Record<string, DomainGroup> = { ...data.domainGroups };
  if (group && group.activeProfileId === profileId) {
    nextGroups[group.id] = {
      ...group,
      activeProfileId: null,
    };
  }

  return {
    domainGroups: nextGroups,
    profiles: nextProfiles,
  };
}

export function setActiveProfile(
  data: ExtensionStorageData,
  groupId: string,
  profileId: string | null,
): ExtensionStorageData {
  const group = data.domainGroups[groupId];
  if (!group) {
    throw new SessionSwitcherError('GROUP_NOT_FOUND', 'Grup domain tidak ditemukan.');
  }

  if (profileId !== null) {
    const profile = data.profiles[profileId];
    if (!profile || profile.groupId !== groupId) {
      throw new SessionSwitcherError('PROFILE_NOT_FOUND', 'Profil tidak ditemukan di grup ini.');
    }
  }

  return {
    ...data,
    domainGroups: {
      ...data.domainGroups,
      [groupId]: {
        ...group,
        activeProfileId: profileId,
      },
    },
  };
}

export function getProfilesForGroup(
  data: ExtensionStorageData,
  group: DomainGroup,
): ProfileSummary[] {
  return Object.values(data.profiles)
    .filter((profile) => profile.groupId === group.id)
    .sort((a, b) => b.updatedAt - a.updatedAt)
    .map((profile) => ({
      id: profile.id,
      groupId: profile.groupId,
      label: profile.label,
      updatedAt: profile.updatedAt,
      cookieCount: profile.cookies.length,
      originCount: Object.keys(profile.storageByOrigin).length,
      isActive: group.activeProfileId === profile.id,
    }));
}

export function getNextProfileId(data: ExtensionStorageData, groupId: string): string | null {
  const group = data.domainGroups[groupId];
  if (!group) {
    return null;
  }

  // Stable alphabetical order so auto-save updating `updatedAt` never breaks A -> B -> C -> A cycling.
  const ordered = Object.values(data.profiles)
    .filter((profile) => profile.groupId === groupId)
    .sort((a, b) => {
      const byLabel = a.label.toLowerCase().localeCompare(b.label.toLowerCase());
      return byLabel !== 0 ? byLabel : a.id.localeCompare(b.id);
    });

  if (ordered.length === 0) {
    return null;
  }

  if (ordered.length === 1) {
    const only = ordered[0];
    return only && only.id !== group.activeProfileId ? only.id : null;
  }

  const currentIndex = ordered.findIndex((profile) => profile.id === group.activeProfileId);
  if (currentIndex === -1) {
    return ordered[0]?.id ?? null;
  }

  const nextIndex = (currentIndex + 1) % ordered.length;
  return ordered[nextIndex]?.id ?? null;
}

export function mergeImportedStorageData(
  current: ExtensionStorageData,
  imported: ExtensionStorageData,
  mode: ImportMode,
): ExtensionStorageData {
  if (mode === 'replace') {
    return {
      domainGroups: { ...imported.domainGroups },
      profiles: { ...imported.profiles },
    };
  }

  const nextGroups: Record<string, DomainGroup> = { ...current.domainGroups };
  const nextProfiles: Record<string, SessionProfile> = { ...current.profiles };
  const groupIdRemap = new Map<string, string>();

  const findGroupOwningDomain = (domain: string): DomainGroup | undefined =>
    Object.values(nextGroups).find((group) => group.domains.includes(domain));

  for (const importedGroup of Object.values(imported.domainGroups)) {
    const existingById = nextGroups[importedGroup.id];
    const existingByDomain = importedGroup.domains
      .map((domain) => findGroupOwningDomain(domain))
      .find((group): group is DomainGroup => group !== undefined);

    const targetGroup = existingByDomain ?? existingById;

    if (targetGroup) {
      groupIdRemap.set(importedGroup.id, targetGroup.id);
      const mergedDomains = [...targetGroup.domains];
      for (const domain of importedGroup.domains) {
        const owner = findGroupOwningDomain(domain);
        if (!owner && !mergedDomains.includes(domain)) {
          mergedDomains.push(domain);
        }
      }
      nextGroups[targetGroup.id] = {
        ...targetGroup,
        domains: mergedDomains,
      };
    } else {
      groupIdRemap.set(importedGroup.id, importedGroup.id);
      nextGroups[importedGroup.id] = {
        ...importedGroup,
        activeProfileId: null,
      };
    }
  }

  for (const importedProfile of Object.values(imported.profiles)) {
    const mappedGroupId = groupIdRemap.get(importedProfile.groupId);
    if (!mappedGroupId || !nextGroups[mappedGroupId]) {
      continue;
    }

    const existingProfile = nextProfiles[importedProfile.id];
    if (existingProfile && existingProfile.groupId === mappedGroupId) {
      nextProfiles[importedProfile.id] =
        importedProfile.updatedAt >= existingProfile.updatedAt
          ? { ...importedProfile, groupId: mappedGroupId }
          : existingProfile;
    } else if (!existingProfile) {
      nextProfiles[importedProfile.id] = {
        ...importedProfile,
        groupId: mappedGroupId,
      };
    } else {
      const remappedId = `${importedProfile.id}_imp`;
      nextProfiles[remappedId] = {
        ...importedProfile,
        id: remappedId,
        groupId: mappedGroupId,
      };
    }
  }

  return {
    domainGroups: nextGroups,
    profiles: nextProfiles,
  };
}
