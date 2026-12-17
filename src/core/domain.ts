import { parse } from 'tldts';
import { SessionSwitcherError } from './errors.js';
import type { SiteContext } from './types.js';

const SUPPORTED_PROTOCOLS = new Set(['http:', 'https:']);

const RESTRICTED_HOSTS = new Set([
  'chrome.google.com',
  'chromewebstore.google.com',
  'microsoftedge.microsoft.com',
]);

export function extractSiteContext(rawUrl: string | undefined): SiteContext {
  if (!rawUrl) {
    throw new SessionSwitcherError(
      'UNSUPPORTED_URL',
      'Tab aktif tidak memiliki URL web yang dapat dikelola.',
    );
  }

  let parsedUrl: URL;
  try {
    parsedUrl = new URL(rawUrl);
  } catch (error) {
    throw new SessionSwitcherError(
      'UNSUPPORTED_URL',
      'URL tab aktif tidak valid atau bukan halaman web.',
      { cause: error },
    );
  }

  if (!SUPPORTED_PROTOCOLS.has(parsedUrl.protocol)) {
    throw new SessionSwitcherError(
      'UNSUPPORTED_URL',
      `Halaman internal (${parsedUrl.protocol}) tidak didukung oleh ekstensi.`,
    );
  }

  const hostname = parsedUrl.hostname.toLowerCase();
  if (!hostname) {
    throw new SessionSwitcherError('UNSUPPORTED_URL', 'Host pada tab aktif tidak ditemukan.');
  }

  const parsedDomain = parse(hostname, { allowPrivateDomains: false });
  const rootDomain = parsedDomain.domain ?? hostname;

  return {
    url: parsedUrl.href,
    origin: parsedUrl.origin,
    hostname,
    rootDomain: rootDomain.toLowerCase(),
  };
}

export function isInjectableUrl(rawUrl: string | undefined): boolean {
  if (!rawUrl) {
    return false;
  }

  try {
    const parsedUrl = new URL(rawUrl);
    if (!SUPPORTED_PROTOCOLS.has(parsedUrl.protocol)) {
      return false;
    }
    const hostname = parsedUrl.hostname.toLowerCase();
    if (RESTRICTED_HOSTS.has(hostname)) {
      return false;
    }
    return true;
  } catch {
    return false;
  }
}

export function normalizeDomainInput(input: string): string {
  const trimmed = input.trim().toLowerCase();
  if (!trimmed) {
    throw new SessionSwitcherError('INVALID_DOMAIN', 'Masukkan nama domain terlebih dahulu.');
  }

  const candidate = trimmed.includes('://') ? trimmed : `https://${trimmed}`;
  let hostname: string;
  try {
    hostname = new URL(candidate).hostname.toLowerCase();
  } catch (error) {
    throw new SessionSwitcherError(
      'INVALID_DOMAIN',
      `Format domain "${input.trim()}" tidak valid.`,
      { cause: error },
    );
  }

  const stripped = hostname.replace(/^\.+|\.+$/g, '');
  if (!stripped || stripped.includes('..') || !/^[a-z0-9.-]+$/.test(stripped)) {
    throw new SessionSwitcherError(
      'INVALID_DOMAIN',
      `Format domain "${input.trim()}" tidak valid.`,
    );
  }

  const parsed = parse(stripped, { allowPrivateDomains: false });
  if (parsed.domain) {
    return parsed.domain.toLowerCase();
  }

  if (parsed.isIp || stripped === 'localhost') {
    return stripped;
  }

  throw new SessionSwitcherError(
    'INVALID_DOMAIN',
    `Domain "${input.trim()}" harus berupa domain web yang valid (contoh: hoyoverse.com).`,
  );
}

export function doesHostMatchDomain(hostname: string, rootDomain: string): boolean {
  const normalizedHost = hostname.toLowerCase().replace(/^\.+/, '');
  const normalizedRoot = rootDomain.toLowerCase().replace(/^\.+/, '');
  return normalizedHost === normalizedRoot || normalizedHost.endsWith(`.${normalizedRoot}`);
}

export function doesUrlMatchDomains(
  rawUrl: string | undefined,
  domains: readonly string[],
): boolean {
  if (!rawUrl || domains.length === 0) {
    return false;
  }

  try {
    const parsedUrl = new URL(rawUrl);
    if (!SUPPORTED_PROTOCOLS.has(parsedUrl.protocol)) {
      return false;
    }
    return domains.some((domain) => doesHostMatchDomain(parsedUrl.hostname, domain));
  } catch {
    return false;
  }
}
