import { describe, expect, it } from 'vitest';
import {
  buildCookieUrl,
  deduplicateCookies,
  toCookieRemoveDetails,
  toCookieSetDetails,
  toStoredCookie,
} from '../../src/core/cookies.js';
import type { StoredCookie } from '../../src/core/types.js';

describe('cookie conversion and restoration', () => {
  it('should preserve HttpOnly, Secure, SameSite, and expirationDate for domain cookies', () => {
    const stored = toStoredCookie({
      name: 'ltoken_v2',
      value: 'secret-token',
      domain: '.hoyolab.com',
      hostOnly: false,
      path: '/',
      secure: true,
      httpOnly: true,
      sameSite: 'no_restriction',
      session: false,
      expirationDate: 1797471300,
    });

    const details = toCookieSetDetails(stored, '0');
    expect(details).toEqual({
      url: 'https://hoyolab.com/',
      name: 'ltoken_v2',
      value: 'secret-token',
      domain: '.hoyolab.com',
      path: '/',
      secure: true,
      httpOnly: true,
      sameSite: 'no_restriction',
      expirationDate: 1797471300,
      storeId: '0',
    });
  });

  it('should omit domain property for host-only cookies to avoid chrome.cookies.set errors', () => {
    const hostOnlyCookie: StoredCookie = {
      name: 'session_id',
      value: 'abc123',
      domain: 'act.hoyolab.com',
      hostOnly: true,
      path: '/app',
      secure: true,
      httpOnly: true,
      sameSite: 'lax',
      session: true,
    };

    const details = toCookieSetDetails(hostOnlyCookie);
    expect(details.url).toBe('https://act.hoyolab.com/app');
    expect('domain' in details).toBe(false);
    expect('expirationDate' in details).toBe(false);
  });

  it('should enforce __Host- prefix invariants and secure flag for sameSite no_restriction', () => {
    const hostPrefixed: StoredCookie = {
      name: '__Host-csrf',
      value: 'xyz',
      domain: 'account.hoyoverse.com',
      hostOnly: false,
      path: '/sub',
      secure: false,
      httpOnly: false,
      sameSite: 'lax',
      session: true,
    };

    const details = toCookieSetDetails(hostPrefixed);
    expect(details.secure).toBe(true);
    expect(details.path).toBe('/');
    expect('domain' in details).toBe(false);
    expect(details.url).toBe('https://account.hoyoverse.com/');

    const crossSite: StoredCookie = {
      name: 'cross',
      value: '1',
      domain: '.example.com',
      hostOnly: false,
      path: '/',
      secure: false,
      httpOnly: false,
      sameSite: 'no_restriction',
      session: true,
    };
    expect(toCookieSetDetails(crossSite).secure).toBe(true);
  });

  it('should preserve partitionKey for partitioned cookies', () => {
    const stored = toStoredCookie({
      name: 'chips',
      value: 'v',
      domain: 'embed.example.com',
      hostOnly: true,
      path: '/',
      secure: true,
      httpOnly: false,
      sameSite: 'no_restriction',
      session: true,
      partitionKey: { topLevelSite: 'https://hoyolab.com' },
    });

    expect(toCookieSetDetails(stored).partitionKey).toEqual({
      topLevelSite: 'https://hoyolab.com',
    });
    expect(toCookieRemoveDetails(stored, '1')).toEqual({
      url: 'https://embed.example.com/',
      name: 'chips',
      storeId: '1',
      partitionKey: { topLevelSite: 'https://hoyolab.com' },
    });
  });

  it('should build cookie URLs and deduplicate cookies by key', () => {
    expect(buildCookieUrl('.example.com', 'login', false)).toBe('http://example.com/login');

    const c1: StoredCookie = {
      name: 'a',
      value: '1',
      domain: '.hoyolab.com',
      hostOnly: false,
      path: '/',
      secure: true,
      httpOnly: true,
      sameSite: 'lax',
      session: true,
    };
    const c2: StoredCookie = { ...c1, value: '2' };
    const result = deduplicateCookies([c1, c2]);
    expect(result).toHaveLength(1);
    expect(result[0]?.value).toBe('2');
  });
});
