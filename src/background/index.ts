import { SessionSwitcherError, toErrorMessage } from '../core/errors.js';
import { logError } from '../core/logger.js';
import type { RuntimeRequest, RuntimeResponse } from '../core/types.js';
import {
  ChromeCookieGateway,
  ChromeStorageRepository,
  ChromeTabGateway,
} from './chrome-adapters.js';
import { SessionOrchestrator } from './orchestrator.js';

const orchestrator = new SessionOrchestrator({
  storage: new ChromeStorageRepository(),
  cookies: new ChromeCookieGateway(),
  tabs: new ChromeTabGateway(),
});

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null;
}

function parseRuntimeRequest(raw: unknown): RuntimeRequest {
  if (!isRecord(raw) || typeof raw['type'] !== 'string') {
    throw new SessionSwitcherError('INVALID_REQUEST', 'Format pesan runtime tidak valid.');
  }

  switch (raw['type']) {
    case 'GET_POPUP_STATE':
      return { type: 'GET_POPUP_STATE' };
    case 'CLEAN_SESSION':
      return { type: 'CLEAN_SESSION' };
    case 'SAVE_SESSION':
      if (typeof raw['label'] !== 'string') {
        throw new SessionSwitcherError('INVALID_REQUEST', 'Label profil wajib berupa teks.');
      }
      if (
        raw['overwriteProfileId'] !== undefined &&
        typeof raw['overwriteProfileId'] !== 'string'
      ) {
        throw new SessionSwitcherError('INVALID_REQUEST', 'ID profil overwrite tidak valid.');
      }
      return raw['overwriteProfileId'] !== undefined
        ? {
            type: 'SAVE_SESSION',
            label: raw['label'],
            overwriteProfileId: raw['overwriteProfileId'],
          }
        : { type: 'SAVE_SESSION', label: raw['label'] };
    case 'SWITCH_PROFILE':
      if (typeof raw['profileId'] !== 'string') {
        throw new SessionSwitcherError('INVALID_REQUEST', 'ID profil wajib diisi.');
      }
      return { type: 'SWITCH_PROFILE', profileId: raw['profileId'] };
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

async function handleRequest(raw: unknown): Promise<RuntimeResponse> {
  try {
    const request = parseRuntimeRequest(raw);
    switch (request.type) {
      case 'GET_POPUP_STATE':
        return { ok: true, data: await orchestrator.getPopupState() };
      case 'SAVE_SESSION':
        return {
          ok: true,
          data: await orchestrator.saveSession(request.label, request.overwriteProfileId),
        };
      case 'SWITCH_PROFILE':
        return { ok: true, data: await orchestrator.switchProfile(request.profileId) };
      case 'CLEAN_SESSION':
        return { ok: true, data: await orchestrator.cleanSession() };
      case 'ADD_DOMAIN_TO_GROUP':
        return { ok: true, data: await orchestrator.addDomain(request.groupId, request.domain) };
      case 'REMOVE_DOMAIN_FROM_GROUP':
        return {
          ok: true,
          data: await orchestrator.removeDomain(request.groupId, request.domain),
        };
      case 'RENAME_PROFILE':
        return {
          ok: true,
          data: await orchestrator.renameProfile(request.profileId, request.label),
        };
      case 'DELETE_PROFILE':
        return { ok: true, data: await orchestrator.deleteProfile(request.profileId) };
    }
  } catch (error) {
    logError('runtime_message_failed', error);
    if (error instanceof SessionSwitcherError) {
      return { ok: false, code: error.code, error: error.message };
    }
    return {
      ok: false,
      code: 'COOKIE_OPERATION_FAILED',
      error: toErrorMessage(error),
    };
  }
}

chrome.runtime.onMessage.addListener((message: unknown, _sender, sendResponse) => {
  void handleRequest(message).then(sendResponse);
  return true;
});
