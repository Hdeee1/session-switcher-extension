import { SessionSwitcherError } from './errors.js';
import type { RuntimeRequest, SessionScope } from './types.js';

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null;
}

function parseSessionScope(raw: unknown): SessionScope | undefined {
  if (raw === undefined) {
    return undefined;
  }
  if (raw === 'active-page' || raw === 'group') {
    return raw;
  }
  throw new SessionSwitcherError('INVALID_REQUEST', 'Cakupan sesi tidak valid.');
}

export function parseRuntimeRequest(raw: unknown): RuntimeRequest {
  if (!isRecord(raw) || typeof raw['type'] !== 'string') {
    throw new SessionSwitcherError('INVALID_REQUEST', 'Format pesan runtime tidak valid.');
  }

  switch (raw['type']) {
    case 'GET_POPUP_STATE':
      return { type: 'GET_POPUP_STATE' };
    case 'CLEAN_SESSION': {
      const scope = parseSessionScope(raw['scope']);
      return scope !== undefined ? { type: 'CLEAN_SESSION', scope } : { type: 'CLEAN_SESSION' };
    }
    case 'SAVE_SESSION': {
      if (typeof raw['label'] !== 'string') {
        throw new SessionSwitcherError('INVALID_REQUEST', 'Label profil wajib berupa teks.');
      }
      if (
        raw['overwriteProfileId'] !== undefined &&
        typeof raw['overwriteProfileId'] !== 'string'
      ) {
        throw new SessionSwitcherError('INVALID_REQUEST', 'ID profil overwrite tidak valid.');
      }
      const scope = parseSessionScope(raw['scope']);
      return {
        type: 'SAVE_SESSION',
        label: raw['label'],
        ...(raw['overwriteProfileId'] !== undefined
          ? { overwriteProfileId: raw['overwriteProfileId'] }
          : {}),
        ...(scope !== undefined ? { scope } : {}),
      };
    }
    case 'SWITCH_PROFILE': {
      if (typeof raw['profileId'] !== 'string') {
        throw new SessionSwitcherError('INVALID_REQUEST', 'ID profil wajib diisi.');
      }
      const scope = parseSessionScope(raw['scope']);
      return scope !== undefined
        ? { type: 'SWITCH_PROFILE', profileId: raw['profileId'], scope }
        : { type: 'SWITCH_PROFILE', profileId: raw['profileId'] };
    }
    case 'ADD_DOMAIN_TO_GROUP':
      if (typeof raw['groupId'] !== 'string' || typeof raw['domain'] !== 'string') {
        throw new SessionSwitcherError('INVALID_REQUEST', 'Parameter grup dan domain wajib diisi.');
      }
      return {
        type: 'ADD_DOMAIN_TO_GROUP',
        groupId: raw['groupId'],
        domain: raw['domain'],
      };
    case 'REMOVE_DOMAIN_FROM_GROUP':
      if (typeof raw['groupId'] !== 'string' || typeof raw['domain'] !== 'string') {
        throw new SessionSwitcherError('INVALID_REQUEST', 'Parameter grup dan domain wajib diisi.');
      }
      return {
        type: 'REMOVE_DOMAIN_FROM_GROUP',
        groupId: raw['groupId'],
        domain: raw['domain'],
      };
    case 'RENAME_PROFILE':
      if (typeof raw['profileId'] !== 'string' || typeof raw['label'] !== 'string') {
        throw new SessionSwitcherError('INVALID_REQUEST', 'ID profil dan label baru wajib diisi.');
      }
      return {
        type: 'RENAME_PROFILE',
        profileId: raw['profileId'],
        label: raw['label'],
      };
    case 'DELETE_PROFILE':
      if (typeof raw['profileId'] !== 'string') {
        throw new SessionSwitcherError('INVALID_REQUEST', 'ID profil wajib diisi.');
      }
      return { type: 'DELETE_PROFILE', profileId: raw['profileId'] };
    default:
      throw new SessionSwitcherError('INVALID_REQUEST', `Aksi tidak dikenal: ${raw['type']}`);
  }
}
