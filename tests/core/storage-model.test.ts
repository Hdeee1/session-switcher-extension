import { describe, expect, it } from 'vitest';
import { SessionSwitcherError } from '../../src/core/errors.js';
import {
  addDomainToGroup,
  createEmptyStorageData,
  deleteProfile,
  ensureGroupForDomain,
  getNextProfileId,
  getProfilesForGroup,
  mergeImportedStorageData,
  removeDomainFromGroup,
  renameProfile,
  setActiveProfile,
  upsertProfile,
  validateStorageData,
} from '../../src/core/storage-model.js';

describe('storage-model domain groups and profiles', () => {
  it('should create a domain group and enforce unique domain ownership across groups', () => {
    let idCounter = 0;
    const nextId = () => `id_${String(++idCounter)}`;

    let data = createEmptyStorageData();
    const first = ensureGroupForDomain(data, 'hoyolab.com', nextId);
    data = first.data;
    expect(first.created).toBe(true);
    expect(first.group.domains).toEqual(['hoyolab.com']);

    data = addDomainToGroup(data, first.group.id, 'hoyoverse.com');
    expect(data.domainGroups[first.group.id]?.domains).toEqual(['hoyolab.com', 'hoyoverse.com']);

    // Adding the same domain again is a no-op.
    expect(addDomainToGroup(data, first.group.id, 'hoyoverse.com')).toBe(data);

    // Another group cannot claim a domain already owned by the first group.
    const second = ensureGroupForDomain(data, 'github.com', nextId);
    data = second.data;
    expect(() => addDomainToGroup(data, second.group.id, 'hoyoverse.com')).toThrow(
      SessionSwitcherError,
    );

    // Removing a domain works until only 1 remains.
    data = removeDomainFromGroup(data, first.group.id, 'hoyoverse.com');
    expect(data.domainGroups[first.group.id]?.domains).toEqual(['hoyolab.com']);
    expect(() => removeDomainFromGroup(data, first.group.id, 'hoyolab.com')).toThrow(
      SessionSwitcherError,
    );
  });

  it('should save, overwrite with per-origin storage merge, rename, and delete profiles', () => {
    let data = createEmptyStorageData();
    const ensured = ensureGroupForDomain(data, 'hoyolab.com', () => 'grp_1');
    data = ensured.data;

    const saved = upsertProfile(data, {
      groupId: 'grp_1',
      label: 'Akun Utama',
      cookies: [],
      storageByOrigin: {
        'https://www.hoyolab.com': {
          localStorage: { theme: 'dark' },
          sessionStorage: {},
        },
      },
      now: 1000,
      createId: () => 'prof_1',
    });
    data = saved.data;
    expect(data.domainGroups['grp_1']?.activeProfileId).toBe('prof_1');

    // Overwrite from another subdomain merges storageByOrigin.
    const updated = upsertProfile(data, {
      groupId: 'grp_1',
      label: 'Akun Utama',
      cookies: [],
      storageByOrigin: {
        'https://act.hoyolab.com': {
          localStorage: { checkin: 'done' },
          sessionStorage: { s: '1' },
        },
      },
      now: 2000,
      overwriteProfileId: 'prof_1',
      createId: () => 'unused',
    });
    data = updated.data;
    expect(Object.keys(data.profiles['prof_1']?.storageByOrigin ?? {})).toEqual([
      'https://www.hoyolab.com',
      'https://act.hoyolab.com',
    ]);

    data = renameProfile(data, 'prof_1', 'Main Account');
    expect(data.profiles['prof_1']?.label).toBe('Main Account');

    const group = data.domainGroups['grp_1'];
    expect(group).toBeDefined();
    const summaries = getProfilesForGroup(data, group ?? ensured.group);
    expect(summaries).toHaveLength(1);
    expect(summaries[0]?.isActive).toBe(true);
    expect(summaries[0]?.originCount).toBe(2);

    // Deleting active profile clears activeProfileId.
    data = deleteProfile(data, 'prof_1');
    expect(data.profiles['prof_1']).toBeUndefined();
    expect(data.domainGroups['grp_1']?.activeProfileId).toBeNull();
  });

  it('should reject invalid labels and corrupted storage payloads', () => {
    const ensured = ensureGroupForDomain(createEmptyStorageData(), 'example.com', () => 'g1');
    expect(() =>
      upsertProfile(ensured.data, {
        groupId: 'g1',
        label: '   ',
        cookies: [],
        storageByOrigin: {},
        now: 1,
        createId: () => 'p1',
      }),
    ).toThrow(SessionSwitcherError);

    expect(() => setActiveProfile(ensured.data, 'g1', 'missing')).toThrow(SessionSwitcherError);

    expect(validateStorageData(undefined)).toEqual(createEmptyStorageData());
    expect(() => validateStorageData('corrupt')).toThrow(SessionSwitcherError);
    expect(() => validateStorageData({ domainGroups: 'bad' })).toThrow(SessionSwitcherError);
    expect(() => validateStorageData({ domainGroups: { g1: { id: 1 } } })).toThrow(
      SessionSwitcherError,
    );
    expect(() => validateStorageData({ profiles: 'bad' })).toThrow(SessionSwitcherError);
    expect(() => validateStorageData({ profiles: { p1: { id: 123 } } })).toThrow(
      SessionSwitcherError,
    );
    expect(() =>
      validateStorageData({
        profiles: {
          p1: {
            id: 'p1',
            groupId: 'g1',
            label: 'A',
            updatedAt: 1,
            cookies: [],
            storageByOrigin: { 'https://a.com': { localStorage: { x: 1 }, sessionStorage: {} } },
          },
        },
      }),
    ).toThrow(SessionSwitcherError);

    // Valid full storage round-trip
    const valid = validateStorageData({
      domainGroups: {
        g1: { id: 'g1', name: 'hoyolab.com', domains: ['hoyolab.com'], activeProfileId: 'p1' },
      },
      profiles: {
        p1: {
          id: 'p1',
          groupId: 'g1',
          label: 'Akun A',
          updatedAt: 100,
          cookies: [
            {
              name: 'sid',
              value: 'v',
              domain: '.hoyolab.com',
              hostOnly: false,
              path: '/',
              secure: true,
              httpOnly: true,
              sameSite: 'lax',
              session: true,
            },
          ],
          storageByOrigin: {
            'https://hoyolab.com': { localStorage: { k: 'v' }, sessionStorage: { s: '1' } },
          },
        },
      },
    });
    expect(valid.profiles['p1']?.label).toBe('Akun A');

    // Missing entity guards
    expect(() => addDomainToGroup(ensured.data, 'missing', 'a.com')).toThrow(SessionSwitcherError);
    expect(() => removeDomainFromGroup(ensured.data, 'missing', 'a.com')).toThrow(
      SessionSwitcherError,
    );
    expect(removeDomainFromGroup(ensured.data, 'g1', 'absent.com')).toBe(ensured.data);
    expect(() => renameProfile(ensured.data, 'missing', 'New')).toThrow(SessionSwitcherError);
    expect(() => deleteProfile(ensured.data, 'missing')).toThrow(SessionSwitcherError);
    expect(() => setActiveProfile(ensured.data, 'missing', null)).toThrow(SessionSwitcherError);
  });

  it('should cycle profiles in stable alphabetical order independent of updatedAt', () => {
    let data = createEmptyStorageData();
    const ensured = ensureGroupForDomain(data, 'hoyolab.com', () => 'g1');
    data = ensured.data;

    data = upsertProfile(data, {
      groupId: 'g1',
      label: 'Akun C',
      cookies: [],
      storageByOrigin: {},
      now: 300,
      createId: () => 'p_c',
    }).data;
    data = upsertProfile(data, {
      groupId: 'g1',
      label: 'Akun A',
      cookies: [],
      storageByOrigin: {},
      now: 100,
      createId: () => 'p_a',
    }).data;
    data = upsertProfile(data, {
      groupId: 'g1',
      label: 'Akun B',
      cookies: [],
      storageByOrigin: {},
      now: 200,
      createId: () => 'p_b',
    }).data;

    // Active is p_b -> next is p_c -> next is p_a -> next is p_b
    expect(getNextProfileId(data, 'g1')).toBe('p_c');
    data = setActiveProfile(data, 'g1', 'p_c');
    expect(getNextProfileId(data, 'g1')).toBe('p_a');
    data = setActiveProfile(data, 'g1', 'p_a');
    expect(getNextProfileId(data, 'g1')).toBe('p_b');
    expect(getNextProfileId(data, 'missing')).toBeNull();
  });

  it('should merge and replace imported storage data without domain conflicts', () => {
    const current = {
      domainGroups: {
        g_local: {
          id: 'g_local',
          name: 'hoyolab.com',
          domains: ['hoyolab.com'],
          activeProfileId: 'p1',
        },
      },
      profiles: {
        p1: {
          id: 'p1',
          groupId: 'g_local',
          label: 'Local A',
          updatedAt: 100,
          cookies: [],
          storageByOrigin: {},
        },
      },
    };

    const imported = {
      domainGroups: {
        g_remote: {
          id: 'g_remote',
          name: 'hoyolab.com',
          domains: ['hoyolab.com', 'hoyoverse.com'],
          activeProfileId: 'p2',
        },
        g_github: {
          id: 'g_github',
          name: 'github.com',
          domains: ['github.com'],
          activeProfileId: 'p3',
        },
      },
      profiles: {
        p2: {
          id: 'p2',
          groupId: 'g_remote',
          label: 'Remote B',
          updatedAt: 200,
          cookies: [],
          storageByOrigin: {},
        },
        p3: {
          id: 'p3',
          groupId: 'g_github',
          label: 'GH',
          updatedAt: 300,
          cookies: [],
          storageByOrigin: {},
        },
      },
    };

    const merged = mergeImportedStorageData(current, imported, 'merge');
    expect(Object.keys(merged.domainGroups)).toEqual(['g_local', 'g_github']);
    expect(merged.domainGroups['g_local']?.domains).toEqual(['hoyolab.com', 'hoyoverse.com']);
    expect(merged.profiles['p2']?.groupId).toBe('g_local');
    expect(merged.profiles['p3']?.groupId).toBe('g_github');
    expect(merged.domainGroups['g_github']?.activeProfileId).toBeNull();

    const replaced = mergeImportedStorageData(current, imported, 'replace');
    expect(Object.keys(replaced.domainGroups)).toEqual(['g_remote', 'g_github']);
    expect(replaced.profiles['p1']).toBeUndefined();
  });
});
