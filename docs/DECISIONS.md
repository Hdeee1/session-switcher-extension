# Architecture & Engineering Decisions

## 2026-12-17 Initial Stack & MV3 Bundling

Context: Building a personal Chromium Manifest V3 extension for instant multi-account session switching with zero runtime bloat and strict TypeScript safety.

Decision: Use TypeScript 5, vanilla HTML/CSS, and Vite 8 multi-entry bundling (`src/popup/index.html` + ES module `src/background/index.ts`) with `pnpm`, `vitest` (`@vitest/coverage-v8`), `eslint` (`typescript-eslint` strictTypeChecked), and `prettier`. Use `tldts` as the sole runtime dependency for accurate eTLD+1 extraction.

Consequences: Fast popup startup (no UI framework overhead), deterministic MV3 build output in `dist/` without fragile third-party extension bundler plugins, and high unit-testability by isolating pure domain logic in `src/core/`.

## 2026-12-17 Cookie & Storage Fidelity Model

Context: Chromium `chrome.cookies.set` rejects host-only cookies if `domain` is supplied, requires `secure: true` for `sameSite: "no_restriction"` and `__Host-`/`__Secure-` prefixes, and omits `expirationDate` for session cookies. Multi-subdomain sites (such as `www.hoyolab.com` + `act.hoyolab.com`) also hold independent `localStorage`/`sessionStorage` per origin.

Decision: Persist `hostOnly`, `session`, and optional `partitionKey` on every `StoredCookie`; merge `storageByOrigin` per origin on profile overwrite; clear and inject storage across all open tabs matching the domain group during switch/clean operations; enforce single-group ownership per root domain.

Consequences: Reliable cookie restoration without `chrome.cookies.set` errors and consistent multi-tab, multi-subdomain session state.
