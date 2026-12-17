# Personal Session Switcher (Chromium / Brave MV3)

Personal browser extension for saving and switching multi-account login sessions across single or grouped domains (e.g., `hoyolab.com` + `hoyoverse.com`) in one click without triggering server-side logout.

## Prerequisites

- Node.js `26.15.0` (see `.nvmrc`)
- `pnpm`
- Chromium-based browser (Brave, Google Chrome, Arc, Edge)

## Setup & Development

```bash
pnpm install --frozen-lockfile
pnpm build
```

For watch builds while developing:

```bash
pnpm dev
```

## Load Unpacked Extension in Brave / Chrome

1. Run `pnpm build` to generate the `dist/` directory.
2. Open `brave://extensions` (or `chrome://extensions`).
3. Enable **Developer mode**.
4. Click **Load unpacked** and select the `dist/` folder.

## Keyboard Shortcuts

- `Alt+Shift+S` — Open the Session Switcher popup.
- `Alt+Shift+N` — Cycle to the next saved profile for the active tab's domain group (auto-saves the current active profile before switching).

Shortcuts can be customized at `brave://extensions/shortcuts` or `chrome://extensions/shortcuts`.

## Encrypted Backup

Open the **Cadangan** drawer in the popup (available on any tab, including internal browser pages) to export or import all domain groups and profiles as an `AES-256-GCM` (`PBKDF2-SHA256`, 600,000 iterations) encrypted JSON file.

## Verification Commands

```bash
pnpm lint
pnpm format:check
pnpm typecheck
pnpm test:coverage
pnpm build
pnpm audit
```
