import { SessionSwitcherError, toErrorMessage } from '../core/errors.js';
import { logError } from '../core/logger.js';
import { parseRuntimeRequest } from '../core/runtime-request.js';
import type { RuntimeResponse } from '../core/types.js';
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

async function handleRequest(raw: unknown): Promise<RuntimeResponse> {
  try {
    const request = parseRuntimeRequest(raw);
    switch (request.type) {
      case 'GET_POPUP_STATE':
        return { ok: true, data: await orchestrator.getPopupState() };
      case 'SAVE_SESSION':
        return {
          ok: true,
          data: await orchestrator.saveSession(
            request.label,
            request.overwriteProfileId,
            request.scope,
          ),
        };
      case 'SWITCH_PROFILE':
        return {
          ok: true,
          data: await orchestrator.switchProfile(request.profileId, request.scope),
        };
      case 'CLEAN_SESSION':
        return { ok: true, data: await orchestrator.cleanSession(request.scope) };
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
