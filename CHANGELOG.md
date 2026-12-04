# Changelog

All notable changes to this project will be documented in this file.

The format is based on [Keep a Changelog](https://keepachangelog.com/en/1.1.0/).

## [Unreleased]

### Added

- v2 redesign per DESIGN_SPEC: canonical STATE_MODEL, Command Desk, camera-fit
  tiers with ResizeObserver + sprite retargeting, Imhof labels with leader
  lines, walk paths, bottom sheet + HUD chips, 90-second soft refresh,
  reduced-motion branches, and a11y (keyboard cursor, aria-live, 44px targets).
- Live agent-event collection via worker, wired into the frontend.

### Fixed

- CI status fallback (check-runs + runs API) and per-repo 30-day commit counts.
- Tier-S cap reapplied on tier change; duplicate agent rows; badge/ring CSS
  clash; sprite spread.
