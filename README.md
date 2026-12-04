# DraftByte Command Center

A personal GitHub Command Center & Live AI Agent Workspace — a static, neo-brutalist
single-page site with an isometric "dev office" canvas where AI agent sprites occupy
workstations, plus an honest project catalog and activity timeline.

## What it shows

- **Isometric canvas** (`#office`): a 2D isometric dev office with six workstations —
  Research Desk, Code Bay, Test Rig, Review Board, Ops Pit, Idle Lounge. Agent sprites
  walk to the station matching their state (`thinking→Research Desk`, `writing→Code Bay`,
  `testing/debugging→Test Rig`, `reviewing/done→Review Board`, `error→Ops Pit`,
  `idle→Idle Lounge`). Sprites are colored by state; a ring around the head shows
  **fidelity**: solid = verified, plain = inferred, dashed = SIMULATED (never rendered
  like live data). Animation runs at ~20 fps, stops when the tab is hidden, and is
  disabled entirely under `prefers-reduced-motion`.
- **Activity timeline**: latest push / release / CI events derived from `state.json`.
- **Project catalog**: one card per repo with language chip, stars, issues, CI pill,
  latest release, topics, GitHub link.
- **Honest freshness**: a prominent "synced N min ago" chip computed from
  `state.json → generated_at`; no fake "live" claims. If no agent events exist,
  the workspace shows an honest empty state.

## Architecture

```
 GitHub API (repos, releases, CI runs, events)
        │  every 5 min (cron) + workflow_dispatch
        ▼
 .github/workflows/sync.yml ──► generate.py (stdlib only)
        │                        ├─ builds docs/data/state.json  (command-center.state/v1)
        │                        ├─ writes docs/data/agents.json  (empty stub unless present)
        │                        ├─ rate-limit: keeps last-good state
        │                        └─ copies index.html/style.css/app.js → docs/
        ▼                     commit data/ with [skip ci]
 GitHub Pages ◄── upload-pages-artifact + deploy-pages
        │
        ▼  browser
 index.html + app.js ──► fetch data/state.json
                      ──► try CONFIG.AGENTS_WORKER_URL (live agent events)
                      ──► fallback data/agents.json (committed snapshot)
```

Agent events contract (`command-center.agents/v1`): the Worker URL is a `CONFIG`
constant at the top of `app.js` (`AGENTS_WORKER_URL`, default `null`), with
`data/agents.json` as fallback. Agents may be an empty array — the canvas then shows
an honest empty workspace, no simulated activity.

## Honest limitations

- **Data freshness 5–15 min**: data comes from a cron-driven CI sync; the site is
  static and clearly labels data age instead of pretending to be live.
- **Agent states are inferred**: unless a Worker supplies verified events, agent
  status/fidelity comes from committed snapshots and is marked `inferred` (or
  `simulated`, rendered with dashed borders and a SIMULATED label — never like live).
- No framework, no build step, no external JS deps; fonts load from Google Fonts CDN.
- Rate-limited GitHub API runs fall back to the last-good `state.json`.

## Setup

- Site: open `docs/index.html` (or deploy `docs/` via GitHub Pages; `sync.yml` does it).
- Regenerate data locally:
  ```bash
  GITHUB_TOKEN=ghp_xxx python generate.py           # live GitHub API
  python generate.py --snapshot fixtures/state.json # fixture mode (tests / first commit)
  ```
- Tests: `python -m unittest test_generate -v` (stdlib only).
- CI: `ci.yml` runs the unittest suite on Python 3.11 / ubuntu-latest;
  `sync.yml` syncs data every 5 minutes and deploys Pages.
- Live agent events: set `CONFIG.AGENTS_WORKER_URL` at the top of `app.js` once the
  Worker exists.
