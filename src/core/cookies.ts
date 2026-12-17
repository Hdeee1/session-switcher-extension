import type { CookiePartitionKey, CookieSameSite, StoredCookie } from './types.js';

export interface ChromeCookieLike {
  readonly name: string;
  readonly value: string;
  readonly domain: string;
  readonly hostOnly: boolean;
  readonly path: string;
  readonly secure: boolean;
  readonly httpOnly: boolean;
  readonly sameSite: string;
  readonly session: boolean;
  readonly expirationDate?: number | undefined;
  readonly partitionKey?: CookiePartitionKey | undefined;
}

const VALID_SAME_SITE = new Set<CookieSameSite>(['unspecified', 'no_restriction', 'lax', 'strict']);

function normalizeSameSite(value: string): CookieSameSite {
  return VALID_SAME_SITE.has(value as CookieSameSite) ? (value as CookieSameSite) : 'unspecified';
}

export function toStoredCookie(cookie: ChromeCookieLike): StoredCookie {
  const base: StoredCookie = {
    name: cookie.name,
    value: cookie.value,
    domain: cookie.domain,
    hostOnly: cookie.hostOnly,
    path: cookie.path || '/',
    secure: cookie.secure,
    httpOnly: cookie.httpOnly,
    sameSite: normalizeSameSite(cookie.sameSite),
    session: cookie.session,
  };

  let result: StoredCookie = base;
  if (!cookie.session && typeof cookie.expirationDate === 'number') {
    result = { ...result, expirationDate: cookie.expirationDate };
  }
  if (
    cookie.partitionKey &&
    (cookie.partitionKey.topLevelSite || cookie.partitionKey.hasCrossSiteAncestor !== undefined)
  ) {
    result = { ...result, partitionKey: cookie.partitionKey };
  }
  return result;
}

export function buildCookieUrl(domain: string, path: string, secure: boolean): string {
  const protocol = secure ? 'https' : 'http';
  const cleanHost = domain.replace(/^\.+/, '');
  const normalizedPath = path.startsWith('/') ? path : `/${path}`;
  return `${protocol}://${cleanHost}${normalizedPath}`;
}

export function toCookieSetDetails(
  cookie: StoredCookie,
  storeId?: string,
): chrome.cookies.SetDetails {
  const isHostPrefixed = cookie.name.startsWith('__Host-');
  const isSecurePrefixed = cookie.name.startsWith('__Secure-');
  const secure =
    cookie.secure || cookie.sameSite === 'no_restriction' || isHostPrefixed || isSecurePrefixed;
  const path = isHostPrefixed ? '/' : cookie.path || '/';
  const hostOnly = isHostPrefixed ? true : cookie.hostOnly;
  const url = buildCookieUrl(cookie.domain, path, secure);

  const details: chrome.cookies.SetDetails = {
    url,
    name: cookie.name,
    value: cookie.value,
    path,
    secure,
    httpOnly: cookie.httpOnly,
    sameSite: cookie.sameSite,
  };

  // Host-only cookies MUST omit `domain`; passing `domain` turns them into domain cookies.
  if (!hostOnly) {
    details.domain = cookie.domain;
  }

  if (!cookie.session && typeof cookie.expirationDate === 'number') {
    details.expirationDate = cookie.expirationDate;
  }

  if (storeId) {
    details.storeId = storeId;
  }

  if (cookie.partitionKey) {
    details.partitionKey = { ...cookie.partitionKey };
  }

  return details;
}

export function toCookieRemoveDetails(
  cookie: Pick<StoredCookie, 'name' | 'domain' | 'path' | 'secure' | 'partitionKey'>,
  storeId?: string,
): chrome.cookies.CookieDetails {
  const details: chrome.cookies.CookieDetails = {
    url: buildCookieUrl(cookie.domain, cookie.path || '/', cookie.secure),
    name: cookie.name,
  };

  if (storeId) {
    details.storeId = storeId;
  }

  if (cookie.partitionKey) {
    details.partitionKey = { ...cookie.partitionKey };
  }

  return details;
}

export function deduplicateCookies(cookies: readonly StoredCookie[]): StoredCookie[] {
  const seen = new Map<string, StoredCookie>();
  for (const cookie of cookies) {
    const partition = cookie.partitionKey?.topLevelSite ?? '';
    const key = `${cookie.name}\0${cookie.domain}\0${cookie.path}\0${String(cookie.hostOnly)}\0${partition}`;
    seen.set(key, cookie);
  }
  return Array.from(seen.values());
}
