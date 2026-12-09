# Changelog

From 0.2.0 this package is published with each Pi Bot release under the same version; npm already
has 0.1.3 and 0.1.4, so those releases skip it.

## [0.2.0] - Unreleased

- `pi install npm:pibot-desktop` now installs the Pi Bot desktop app when it is missing: it
  downloads the installer from pibot.space, checks it against the published SHA-512, installs it
  (macOS Applications, Windows per-user, Linux AppImage with a menu entry) and opens it. An
  installed Pi Bot is never replaced. pi reports the outcome at its next start.
- With pnpm or bun (no install scripts) pi asks once at its next start; `/pibot` offers the
  install whenever Pi Bot is missing. `PIBOT_DESKTOP_NO_APP=1` keeps the old command-only install.

## [0.1.4] - 2026-12-02

- A fuller README: what Pi Bot does, screenshots, and how to bring pi skills over.

## [0.1.3] - 2026-12-03

- First release: `/pibot` opens Pi Bot, or says where to download it.
