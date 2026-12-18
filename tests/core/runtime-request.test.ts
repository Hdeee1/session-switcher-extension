import { describe, expect, it } from 'vitest';
import { SessionSwitcherError } from '../../src/core/errors.js';
import { parseRuntimeRequest } from '../../src/core/runtime-request.js';

describe('parseRuntimeRequest', () => {
  it('should parse valid scoped and unscoped session requests', () => {
    expect(parseRuntimeRequest({ type: 'GET_POPUP_STATE' })).toEqual({ type: 'GET_POPUP_STATE' });
    expect(parseRuntimeRequest({ type: 'CLEAN_SESSION' })).toEqual({ type: 'CLEAN_SESSION' });
    expect(parseRuntimeRequest({ type: 'CLEAN_SESSION', scope: 'group' })).toEqual({
      type: 'CLEAN_SESSION',
      scope: 'group',
    });
    expect(
      parseRuntimeRequest({
        type: 'SAVE_SESSION',
        label: 'Akun Utama',
        overwriteProfileId: 'prof_1',
        scope: 'active-page',
      }),
    ).toEqual({
      type: 'SAVE_SESSION',
      label: 'Akun Utama',
      overwriteProfileId: 'prof_1',
      scope: 'active-page',
    });
    expect(
      parseRuntimeRequest({
        type: 'SWITCH_PROFILE',
        profileId: 'prof_1',
        scope: 'group',
      }),
    ).toEqual({
      type: 'SWITCH_PROFILE',
      profileId: 'prof_1',
      scope: 'group',
    });
  });

  it('should parse group and profile management requests', () => {
    expect(
      parseRuntimeRequest({
        type: 'ADD_DOMAIN_TO_GROUP',
        groupId: 'grp_1',
        domain: 'hoyoverse.com',
      }),
    ).toEqual({
      type: 'ADD_DOMAIN_TO_GROUP',
      groupId: 'grp_1',
      domain: 'hoyoverse.com',
    });
    expect(
      parseRuntimeRequest({
        type: 'REMOVE_DOMAIN_FROM_GROUP',
        groupId: 'grp_1',
        domain: 'hoyoverse.com',
      }),
    ).toEqual({
      type: 'REMOVE_DOMAIN_FROM_GROUP',
      groupId: 'grp_1',
      domain: 'hoyoverse.com',
    });
    expect(
      parseRuntimeRequest({
        type: 'RENAME_PROFILE',
        profileId: 'prof_1',
        label: 'Alt',
      }),
    ).toEqual({
      type: 'RENAME_PROFILE',
      profileId: 'prof_1',
      label: 'Alt',
    });
    expect(parseRuntimeRequest({ type: 'DELETE_PROFILE', profileId: 'prof_1' })).toEqual({
      type: 'DELETE_PROFILE',
      profileId: 'prof_1',
    });
  });

  it('should reject invalid scope values and malformed payloads with INVALID_REQUEST', () => {
    const invalidPayloads: unknown[] = [
      null,
      'SWITCH_PROFILE',
      { type: 'UNKNOWN_ACTION' },
      { type: 'CLEAN_SESSION', scope: 'all-tabs' },
      { type: 'SWITCH_PROFILE', profileId: 'prof_1', scope: 123 },
      { type: 'SAVE_SESSION', label: 'A', scope: null },
      { type: 'SAVE_SESSION', label: 42 },
      { type: 'SAVE_SESSION', label: 'A', overwriteProfileId: 123 },
      { type: 'SWITCH_PROFILE' },
      { type: 'ADD_DOMAIN_TO_GROUP', groupId: 'grp_1' },
      { type: 'REMOVE_DOMAIN_FROM_GROUP', domain: 'example.com' },
      { type: 'RENAME_PROFILE', profileId: 'prof_1' },
      { type: 'DELETE_PROFILE' },
    ];

    for (const payload of invalidPayloads) {
      expect(() => parseRuntimeRequest(payload)).toThrow(SessionSwitcherError);
      try {
        parseRuntimeRequest(payload);
      } catch (error) {
        expect(error).toBeInstanceOf(SessionSwitcherError);
        expect((error as SessionSwitcherError).code).toBe('INVALID_REQUEST');
      }
    }
  });
});
