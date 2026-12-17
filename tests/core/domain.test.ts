import { describe, expect, it } from 'vitest';
import {
  doesHostMatchDomain,
  doesUrlMatchDomains,
  extractSiteContext,
  isInjectableUrl,
  normalizeDomainInput,
} from '../../src/core/domain.js';
import { SessionSwitcherError } from '../../src/core/errors.js';

describe('extractSiteContext', () => {
  it('should extract eTLD+1 root domain for standard and multi-part TLDs', () => {
    const hoyolab = extractSiteContext('https://act.hoyolab.com/ys/event/signin');
    expect(hoyolab).toEqual({
      url: 'https://act.hoyolab.com/ys/event/signin',
      origin: 'https://act.hoyolab.com',
      hostname: 'act.hoyolab.com',
      rootDomain: 'hoyolab.com',
    });

    const idSite = extractSiteContext('https://auth.tokopedia.co.id/login');
    expect(idSite.rootDomain).toBe('tokopedia.co.id');
  });

  it('should fallback to hostname for localhost and IP addresses', () => {
    expect(extractSiteContext('http://localhost:3000/dashboard').rootDomain).toBe('localhost');
    expect(extractSiteContext('http://127.0.0.1:8080/').rootDomain).toBe('127.0.0.1');
  });

  it('should throw UNSUPPORTED_URL for internal browser protocols and missing URLs', () => {
    for (const url of [
      undefined,
      '',
      'chrome://extensions',
      'brave://settings',
      'edge://flags',
      'about:blank',
      'file:///tmp/test.html',
      'not-a-valid-url',
    ]) {
      expect(() => extractSiteContext(url)).toThrow(SessionSwitcherError);
    }
  });
});

describe('isInjectableUrl', () => {
  it('should allow standard HTTP/HTTPS pages and block internal or webstore hosts', () => {
    expect(isInjectableUrl('https://act.hoyolab.com/')).toBe(true);
    expect(isInjectableUrl('http://localhost:5173')).toBe(true);
    expect(isInjectableUrl('chrome://extensions')).toBe(false);
    expect(isInjectableUrl('brave://extensions')).toBe(false);
    expect(isInjectableUrl('https://chromewebstore.google.com/detail/abc')).toBe(false);
    expect(isInjectableUrl(undefined)).toBe(false);
  });
});

describe('normalizeDomainInput', () => {
  it('should normalize subdomains, URLs, and casing to eTLD+1', () => {
    expect(normalizeDomainInput('  Hoyoverse.COM  ')).toBe('hoyoverse.com');
    expect(normalizeDomainInput('https://account.hoyoverse.com/login')).toBe('hoyoverse.com');
    expect(normalizeDomainInput('sub.example.co.id')).toBe('example.co.id');
    expect(normalizeDomainInput('localhost')).toBe('localhost');
    expect(normalizeDomainInput('127.0.0.1')).toBe('127.0.0.1');
  });

  it('should reject empty or malformed domains', () => {
    for (const bad of ['', '   ', 'invalid', 'http://', 'foo..bar.com', 'not a domain']) {
      expect(() => normalizeDomainInput(bad)).toThrow(SessionSwitcherError);
    }
  });
});

describe('domain matching', () => {
  it('should match exact domains and subdomains without false positives', () => {
    expect(doesHostMatchDomain('hoyolab.com', 'hoyolab.com')).toBe(true);
    expect(doesHostMatchDomain('act.hoyolab.com', 'hoyolab.com')).toBe(true);
    expect(doesHostMatchDomain('.hoyolab.com', 'hoyolab.com')).toBe(true);
    expect(doesHostMatchDomain('nothoyolab.com', 'hoyolab.com')).toBe(false);
  });

  it('should match URLs against domain group lists', () => {
    const group = ['hoyolab.com', 'hoyoverse.com'];
    expect(doesUrlMatchDomains('https://act.hoyolab.com/ys', group)).toBe(true);
    expect(doesUrlMatchDomains('https://account.hoyoverse.com/', group)).toBe(true);
    expect(doesUrlMatchDomains('https://google.com', group)).toBe(false);
    expect(doesUrlMatchDomains('brave://extensions', group)).toBe(false);
    expect(doesUrlMatchDomains(undefined, group)).toBe(false);
  });
});
