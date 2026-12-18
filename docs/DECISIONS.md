# Architecture & Engineering Decisions

## 2026-12-17 Initial Stack & MV3 Bundling

Context: Building a personal Chromium Manifest V3 extension for instant multi-account session switching with zero runtime bloat and strict TypeScript safety.

Decision: Use TypeScript 5, vanilla HTML/CSS, and Vite 8 multi-entry bundling (`src/popup/index.html` + ES module `src/background/index.ts`) with `pnpm`, `vitest` (`@vitest/coverage-v8`), `eslint` (`typescript-eslint` strictTypeChecked), and `prettier`. Use `tldts` as the sole runtime dependency for accurate eTLD+1 extraction.

Consequences: Fast popup startup (no UI framework overhead), deterministic MV3 build output in `dist/` without fragile third-party extension bundler plugins, and high unit-testability by isolating pure domain logic in `src/core/`.

## 2026-12-17 Cookie & Storage Fidelity Model

Context: Chromium `chrome.cookies.set` rejects host-only cookies if `domain` is supplied, requires `secure: true` for `sameSite: "no_restriction"` and `__Host-`/`__Secure-` prefixes, and omits `expirationDate` for session cookies. Multi-subdomain sites (such as `www.hoyolab.com` + `act.hoyolab.com`) also hold independent `localStorage`/`sessionStorage` per origin.

Decision: Persist `hostOnly`, `session`, and optional `partitionKey` on every `StoredCookie`; merge `storageByOrigin` per origin on profile overwrite; clear and inject storage across all open tabs matching the domain group during switch/clean operations; enforce single-group ownership per root domain.

Consequences: Reliable cookie restoration without `chrome.cookies.set` errors and consistent multi-tab, multi-subdomain session state.

## 2026-12-18 Active-Page Default Session Scope

Context: Switching an account on a page such as `music.youtube.com` previously replaced cookies across all domains in the group (e.g. `google.com`) and reloaded every matching open tab, disrupting unrelated open pages.

Decision: Default `SAVE_SESSION`, `SWITCH_PROFILE`, and `CLEAN_SESSION` to `scope: "active-page"` so only the active page's root-domain cookies are replaced and only the active tab has its storage updated and reloaded. Retain explicit opt-in `scope: "group"` in the Group drawer for multi-domain SSO workflows.

Consequences: Switching accounts no longer disrupts other open tabs or unrelated domains in a group; Chromium's shared cookie jar still applies to domain-wide cookies on future manual reloads of sibling tabs on the same cookie domain.
