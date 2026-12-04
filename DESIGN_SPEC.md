# DESIGN_SPEC.md — DraftByte Command Center v2
Spec only — no implementation. Inputs: `audit-ui-commandcenter.md` (15 defects) + researched visualization techniques (10 items, adopt/adapt/reject decided in §8).

---

## 1. Design goals & non-goals

### Goals
- **G1 — Truthful workspace.** The canvas communicates real state: every state (incl. `orchestrating`) maps to a visible, distinct scene; supervisor's active state is never shown as idle.
- **G2 — Canvas fills the frame.** Scene occupies ≥85% of canvas area at every width; no dead charcoal margins.
- **G3 — One fidelity encoding.** Legend, canvas rings, and badges use a single canonical mapping (§2b) with ≥3:1 contrast on charcoal.
- **G4 — Legible & touchable at 390px.** All text ≥12px rendered, touch targets ≥44px, no canvas label/tile overlap.
- **G5 — Alive but honest.** Per-state motion, hover/tap feedback, live re-fetch (60–120s) with visible state transitions. Nothing fabricated: simulated agents stay marked.
- **G6 — Responsive by container.** Three container-width tiers; tablet 768 no longer "breaks"; resize re-targets sprites.

### Non-goals
- No build step, frameworks, or sprite/image assets (pure vanilla JS + canvas, per repo constraint).
- No sound design (explicitly out of scope).
- No real-time WebSocket/streaming; polling interval is sufficient for a 5-min-sync data source.
- No redesign of catalog card content or timeline data model — only their presentation (§5, §7 phase 6).
- No backend/Worker changes; re-fetch uses existing URLs.

---

## 2. Canonical mappings

### 2a. State → visual (single source of truth; replaces `STATE_COLORS` + `WORKSTATION_FOR_STATE` gaps)

| state | workstation (room) | room landmark color | sprite body color | motion pattern | on-change flash |
|---|---|---|---|---|---|
| `orchestrating` | **Command Desk** (new 7th room, center-back position) | violet `#6c4df6` | violet | **slow violet pulse** on body + pulsing ring on room desk screen; amplitude 2px, period 3s | 1.5s label flash "orchestrating" |
| `thinking` | Research Desk | violet | violet | slow pulse (same family as orchestrating; orchestrating adds a rotating dotted halo so the two remain distinguishable) | 1.5s |
| `writing` | Code Bay | lime `#d8f34e` | lime | **moving stroke on desk screen**: 2 lime dashes sweep across the desk screen rect, loop 1.8s | 1.5s |
| `testing` | Test Rig | tangerine `#ff8a3d` | tangerine | fast small bob (±1.5px, 0.8s) + screen flicker between two tangerine alphas | 1.5s |
| `debugging` | Test Rig | tangerine | tangerine | bob + screen flicker, but body rendered with **cross-hatch pattern overlay** (2 diagonal ink lines) to distinguish from testing | 1.5s |
| `reviewing` | Review Board | pink `#ff6b9a` | pink | gentle sway ±1px horizontal, 2.4s | 1.5s |
| `done` | Review Board | pink | pink | **single pink flash** (body alpha 1→0.35→1 over 600ms) then settle to 60% alpha, static | on entry only |
| `idle` | Idle Lounge | ink-soft gray `#55504a` | ink-soft | **static, dimmed to 55% alpha, no bob** | none |
| `error` | Ops Pit | tangerine-red (see note) | `#e8452c` | **persistent blink** alpha 1↔0.4, 1s, never auto-clears until state changes | persistent blink |
| *(unknown state)* | Idle Lounge + dashed "?" marker | ink-soft | paper | static | 1.5s "?" flash |

**Color reservation rule:** violet is reserved for *active/attention* states (`orchestrating`, `thinking`) and must not appear in any other canvas element (no violet outlines, no violet hover rings). Error uses `#e8452c` (distinct from tangerine `#ff8a3d`, which stays a "busy" color, not a failure color).

**Empty-room convention (audit #3):** a room with no agent renders its desk screen dark charcoal with a small centered `—` glyph and no landmark color. A room that is *unprovisioned* (no agent has ever been reported for that state) is additionally rendered at 35% alpha floor. This distinguishes "empty because no agent yet" from "dead" without inventing activity. `#canvas-empty` overlay remains only for the 0-agents-total case.

### 2b. Fidelity encoding (ONE table; used verbatim by legend dots, canvas rings, badges)

| fidelity | mark (all three surfaces identical) | canvas spec | CSS spec |
|---|---|---|---|
| verified | **solid paper-white ring** | full circle, `strokeStyle:#faf6ed`, lineWidth 2.5, r+3px outside body | `.dot/.badge: background #faf6ed, border 2px solid #191713` |
| inferred | **solid violet ring** (was `#55504a` — fails contrast) | full circle, `strokeStyle:#6c4df6`, lineWidth 2.5 | `.dot/.badge: background #6c4df6, border 2px solid #191713` |
| simulated | **dashed tangerine ring** | `setLineDash([4,3])`, `strokeStyle:#ff8a3d`, lineWidth 2.5 | `.dot/.badge: transparent bg, dashed 2px border #ff8a3d, text #ff8a3d` |

Legend dots render the ring look (hollow circles with these strokes over paper bg) instead of filled dots, so legend = literal preview of the canvas mark. Contrast check: violet on charcoal `#201d18` ≈ 3.2:1; paper ≈ 12:1; tangerine ≈ 6:1. ✅

### 2c. Time encoding (separates time from space)
- **Space (canvas):** rooms/sprites = *what & where now*. No time info drawn on canvas except a tiny `since`-duration under the active-agent label (e.g. `14m`).
- **Time (timeline + bottom sheet):** all temporal data lives in the DOM timeline and the per-run stage timeline in the bottom sheet (§4h). Canvas never draws clocks or progress arcs.

---

## 3. Layout & responsive tiers (by CONTAINER width, not viewport)

Breakpoints are computed in JS from `canvas-frame` clientWidth via `ResizeObserver` and mirrored in CSS with the same values for DOM sections. Container-width thresholds: **<480 / 480–900 / >900** (fallback to viewport media queries for DOM-only rules; the JS tier drives canvas behavior).

| aspect | Tier S (<480) | Tier M (480–900) | Tier L (>900) |
|---|---|---|---|
| agents rendered | **max 6** (active first: error > orchestrating/thinking > writing/testing/reviewing > done/idle); rest collapse to a `+N more` chip | all | all |
| labels | **active agents only** (error, orchestrating, thinking + any state changed <3s ago); others on tap | hover/tap labels | hover labels + persistent names if room count ≤7 |
| room labels | hidden; rooms identified by landmark color + legend strip below canvas | landmark colors; name on hover/tap | permanent room names (≥12px) |
| HUD | **single-column chip strip below canvas** (§4g) | chip strip below canvas (2 rows wrap) | chip strip (desktop) OR side panel — side panel is Tier L only if `canvas-frame` ≥900 *and* vertical space allows; otherwise chip strip |
| canvas height | `aspect-ratio 4/3`, min 300px, max 55vh | `aspect-ratio 16/9`, min 340px | `aspect-ratio 16/8`, max 520px (replaces fixed 60vh) |
| bottom sheet | full-width, 80vh max | centered modal 480px | right-side panel 380px |
| header | brand + meta stack vertically (fixes audit #9) | single row, meta right-aligned | single row |
| timeline | single column rows | single column | 2-column grid of rows (≤12 items) |
| DOM breakpoints | keep 480px MQ, add **768px MQ** adjusting `.site-header` (no wrap: allow `flex-wrap:nowrap` + meta shrink) and `#office` height | | |

Camera fit (audit #1, #2): `layoutWorkstations` computes `tileW` from the bounding box needed for 2×3+1 rooms and the canvas box: `tileW = clamp(min(w/4.4, h/2.6), 54, 130)`; grid is centered with the Command Desk tile added (7 rooms: 2 rows — Command Desk centered above the 2×3 grid, or 3+4 layout at Tier L). Scene fill is asserted ≥85% in the phase-1 acceptance test.

---

## 4. Canvas architecture (app.js changes)

### 4a. Data / refresh (audit #6, fetch-once bug at app.js:397-415)
- Extract `refreshData()`: re-fetches `AGENTS_WORKER_URL` (then `AGENTS_FALLBACK_URL` on null) + `STATE_URL`; re-runs `renderCatalog`, `renderTimeline`, `renderAgentList`, `office.syncSprites(agents, {soft:true})`.
- Poll every **90s** (`CONFIG.REFETCH_SECONDS = 90`), `setTimeout` chain (not `setInterval`, avoids overlap). Only re-render DOM sections if JSON actually changed (cheap `JSON.stringify` compare of `agents` array and `state.generated_at`).
- `syncSprites(agents, {soft})`: in soft mode, match by `agent_id`; update `agent` object and state-derived fields **in place** (keep position/walk); new agents enter via entrance walk; vanished agents walk to canvas edge and are removed.
- `since` timestamp per agent drives the HUD duration; a `stateChangedAt` per sprite drives the 1.5s label flash and `done` settle animation.

### 4b. Resize pipeline (audit #10, app.js:215-225)
Replace window-resize listener with `ResizeObserver` on `canvas-frame`:
1. Debounce via rAF (coalesce).
2. DPR-correct backing store (already correct — keep): `canvas.width = round(cssW*dpr)`; single `ctx.setTransform(dpr,0,0,dpr,0,0)`.
3. `layoutWorkstations()` **then `retargetSprites()`**: recompute every sprite's `tx/ty` from its *current* state (not just at sync). Sprites mid-walk keep their progress ratio along the path (re-sample path endpoints) — this is the defect-10 fix.
4. Full re-render immediately (no waiting for next frame).

### 4c. Render loop structure
Keep 20fps rAF loop. Per frame: `step()` (advance tweens) → `drawFrame()`. Pause when `document.hidden` (existing) **and** when all tweens are idle *and* no pulsing/blinking state is present — static scenes stop the loop (battery), any state change or hover restarts it.

### 4d. Walk-path system (research #4)
- `computePath(from, to)`: precomputed L-shaped isometric path — 2 segments: iso-diagonal then iso-orthogonal, sampled every ~6px into a point list stored on the sprite (`s.path`, `s.pathPos`).
- `step()` advances `s.pathPos += speed*dt`; position = path interpolation with uniform `easeInOutQuad` applied to overall progress. **No direct-line teleporting, no per-axis velocity hack** (replaces the hypot lerp at app.js:293-295).
- Walk duration normalized to ~0.9s regardless of distance; arrival triggers idle bob start.
- Reduced motion: skip path; teleport + 200ms alpha crossfade on the sprite (draw twice: old pos fading out, new pos fading in).

### 4e. Label placement (audit #4, research #2) — Imhof 8-position algorithm
- Candidate positions relative to sprite bbox: 8 sectors (N, NE, E, SE, S, SW, W, NW) at offset `r+6px`; preferred order S, N, E, W first.
- For each candidate, test intersection against (a) all workstation tile rects, (b) all already-placed label rects, (c) canvas edges. First free candidate wins; if none free, draw **leader line**: 1px paper line from sprite to a free spot ≥12px away, label there.
- Label text: `agent_id` only (state shown via color/motion + HUD); font ≥12px, Tier M/L scales to `clamp(12, tileW*0.13, 14)px`. Measured with `ctx.measureText` for collision boxes.
- Flash rule: on `stateChangedAt`, show full `agent_id · state` label 1.5s regardless of tier, then revert to tier rules.
- `≤490px` container: only active agents get persistent labels (tier rule already covers).

### 4f. Room rendering (research #3 cutaway)
- Each room drawn as: floor diamond → desk block (three-face shading, §4g) → screen rect on desk → landmark.
- **Roof/canopy** (new, gives office feel): drawn only when room has no active agent, at alpha 0.15; hidden entirely when room is active. (Adopted simplified: no full house geometry — a single iso roof plane.)
- Landmark instead of permanent text at Tier S/M: a colored iso object per room (violet holoprojector at Command Desk, lime monitor, tangerine beaker, pink review board, gray couch). Landmark = solid tile-relative polygon in the room's color; name on hover.
- Three-face shading for desk blocks (research #8): top = base `#2a2620`, left face = `darken(base, 20%)`, right = `darken(38%)`, plus 2px `#191713` ink outline on top-face edges, and a soft ellipse shadow beneath desk (radial gradient, alpha 0.35). Pure canvas, no assets. Precompute shaded colors once per layout.
- Sprite body also uses mini three-face shading (head circle stays flat).

### 4g. HUD chip strip (research #7)
New DOM element `#agent-hud` below canvas (rendered by JS, not canvas — keeps text accessible):
- One chip per agent: `name | state-dot (canonical color) | duration-since`. Precision numbers live here; canvas shows pattern only.
- Chip click = same handler as sprite tap (opens bottom sheet). Chips ≥44px tall, ≥12px font. Chips update from the 90s refresh and every 30s for duration re-render.
- Order mirrors render priority (active first).

### 4h. Interactivity & bottom sheet (research #10, audit #6, #13)
- Hit-testing: on `pointermove`/`pointerdown` on canvas, map to nearest sprite bbox or room diamond (sprites first). Hover: sprite outline highlight + label; room hover: name tooltip. `touch-action` stays `none` on canvas; taps route through same handler.
- Tap/click sprite, room, or HUD chip → **bottom sheet** (`<dialog>`-like div, focus-trapped, Esc/overlay closes):
  - Header: agent_id, fidelity badge (canonical §2b), state.
  - **Horizontal per-run stage timeline**: stages = collected events for that agent's repos (push → CI → release) rendered as a horizontal stepper with per-stage time labels (time encoding lives here, per §2c). If no per-agent run data, show account-level recent stages for the mapped repo; if none, an honest "no run data for this agent" line.
- Canvas keyboard access: canvas gets `tabindex="0"`, arrow keys move a selection cursor between sprites/rooms, Enter opens sheet; live `aria-live` region (`#canvas-a11y`, visually hidden) announces "supervisor: orchestrating, 14 minutes" on selection/state change (fixes audit #7's screen-reader gap).

### 4i. Reduced-motion branches (research #9, keep existing app.js:206)
- Walking: teleport + 200ms crossfade (§4d).
- Pulsing/blinking/bob/flicker: **replaced by static color change** (state color held solid; error = solid red body, no blink).
- **Path trace kept**: a static 1px dotted path line from agent to its station is drawn for 1.5s after any reposition (shows movement happened without motion).
- HUD/timeline DOM: CSS `prefers-reduced-motion` block already kills transitions — keep.

### 4j. Functions to add / modify (checklist for implementer)
| function | action |
|---|---|
| `WORKSTATION_FOR_STATE`, `STATE_COLORS` | **replace** with single `STATE_MODEL` table (§2a); add `orchestrating` + `unknown` entries |
| `CONFIG.GRID_WORKSTATIONS` | add Command Desk; add landmark + room-color fields |
| `layoutWorkstations()` | camera-fit sizing (§3), 7-room layout, compute label candidate rects |
| `resize()` | ResizeObserver-driven; call `retargetSprites()` |
| `retargetSprites()` | **new** |
| `syncSprites()` | add `{soft}` merge mode, `stateChangedAt`, entrance/exit walks |
| `computePath()`, `pathPos` stepping | **new** (§4d) |
| `drawTile()` → `drawRoom()` | cutaway roof, landmark, three-face shading, empty-vs-unprovisioned rendering |
| `drawSprite()` | per-state motion dispatch, canonical fidelity ring, 12px labels, no overlap (placement fn) |
| `placeLabel()` | **new** — Imhof 8-position + leader line |
| `hitTest(x,y)` | **new** |
| `openSheet(agentOrRoom)` / `closeSheet()` | **new** |
| `renderHud(agents)` | **new** |
| `refreshData()` + poll | **new**; `main()` slimmed to boot + first refresh |
| tier detection `currentTier()` | **new** (from container width) |

---

## 5. DOM / CSS changes per file

### index.html
| block | change |
|---|---|
| lines 29–33 (`.legend`) | dots → ring-style marks matching §2b (classes `.fidelity-ring.verified/-inferred/-simulated`); add state legend strip (color swatch + state name, 9 entries incl. orchestrating) |
| line 36 (`#office`) | add `tabindex="0"`, `role="application"`, richer aria-label; add `#canvas-a11y` visually-hidden `aria-live="polite"` sibling |
| after line 41 | insert `<div id="agent-hud">` (populated by JS) |
| before `</main>` | insert bottom-sheet markup: `#sheet` (overlay + panel + `#sheet-body`), `hidden` by default |

### style.css
| lines | change |
|---|---|
| 13–14 | `--shadow: 4px 4px 0 var(--ink)` (collision fix); keep `--shadow-sm: 3px 3px 0` |
| 82–85 | replace `.dot.*` rules with ring rendering per §2b |
| 96 | `#office`: remove fixed `60vh` → per-tier `aspect-ratio` + max-height (§3) |
| new | `#agent-hud` chip styles (≥44px height, ≥12px font, wrap), `.fidelity-ring`, state swatch classes, bottom-sheet styles (overlay, panel, focus styles), `.visually-hidden`, `@media (max-width:768px)` header unwrap block, `@media (min-width:901px)` side-panel layout |
| 197–204 | keep 480 block; adjust `#office` to tier aspect-ratio |
| 152, 163–170, 126–128, 181–183 | font-size floors: all `.chip/.pill/.tl-*/.badge-*` → ≥0.8rem (12.8px) |
| 147 | add `.repo-card:focus-within` same lift as hover (audit #13) |

### Footer/timeline links (audit #12)
`.site-footer a`, card title links: `display:inline-block; padding:10px 8px; min-height:44px` (or pseudo-element padding hit area). Card title link gets `::after` covering the card header row.

---

## 6. Accessibility & performance requirements

- **Touch targets ≥44×44px:** all footer links, HUD chips, sheet close button, canvas (canvas itself is large; on-canvas hit slop of 8px around sprites for taps). Acceptance: automated scan finds 0 elements <44px interactive.
- **Fonts:** nothing rendered <12px anywhere — DOM ≥0.8rem, canvas labels ≥12px, tile names ≥12px (Tier L).
- **Shadow collision:** `--shadow: 4px 4px 0` + catalog gap 1.25rem → ≥12px visual gutter; verified by screenshot diff (no shadow touching neighbor card).
- **Contrast:** inferred ring ≥3:1 on charcoal (§2b); all canvas text = paper `#faf6ed` on charcoal; error red vs tangerine distinguishable (ΔE check or side-by-side).
- **Screen reader:** canvas `role="application"` + keyboard cursor (§4h); `aria-live` announcements on selection/state change; HUD strip is the accessible numeric mirror.
- **Focus:** `:focus-visible` outline exists (style.css:34) — extend to HUD chips, sheet, and canvas; focus trap in sheet; Esc closes.
- **Performance:** 20fps cap; loop suspends when idle (§4c); ≤1 fetch per 90s; ResizeObserver coalesced per frame; no per-frame string/gradient allocation (cache shaded colors, gradients per layout). Canvas backing store stays DPR-correct.
- **Reduced motion:** branches per §4i; CSS kill-switch retained.

---

## 7. Phased implementation plan (impact-ordered, acceptance criteria per phase)

**Phase 1 — Truthfulness fixes (P1 #2, #3, part of #5)**
Add `orchestrating` (+`unknown`) to state model; Command Desk room; empty-vs-unprovisioned room rendering; canonical fidelity table applied to legend/rings/badges (§2b).
✅ *Accept:* supervisor with `state:"orchestrating"` renders violet at Command Desk (fixture: current live data); no white fallback sprite for any state in fixtures; legend dot pixel-matches canvas ring color for all 3 fidelities; inferred ring ≥3:1.

**Phase 2 — Scene fill + label collision (P1 #1, #4, #7; audit #10)**
Camera-fit tile sizing (§3); Imhof label placement with leader-line fallback; 12px min canvas fonts; ResizeObserver + `retargetSprites()`.
✅ *Accept:* at 1280/768/390, scene bbox ≥85% of canvas area; at 390 the "supervisor·orchestrating" label does not intersect any tile rect (programmatic rect test); orientation change repositions sprites within 1 frame.

**Phase 3 — Responsive tiers (P2 #8, #9)**
Container-tier detection; Tier S (max 6 agents, active-only labels, HUD single column, 4/3 canvas); 768px CSS breakpoint; header alignment.
✅ *Accept:* at 768px header stays one row; at 390px only active agents have persistent labels and ≤6 sprites drawn; DOM breakpoint behavior matches table §3.

**Phase 4 — Motion & interactivity (P1 #6; research #1, #4, #8, #9, #10)**
Per-state motion dispatch; walk paths with easing; three-face shading + landmarks + cutaway roofs; hover/tap hit-testing; bottom sheet with stage timeline; keyboard cursor + aria-live; HUD chip strip; reduced-motion branches.
✅ *Accept:* each of the 9 states+unknown produces visually distinct pattern (screenshot matrix); no sprite ever jumps straight line mid-room (path sampled); tap sprite opens sheet with ≥1 stage or honest empty message; keyboard-only walkthrough can select any sprite and read state via aria-live; `prefers-reduced-motion` shows no bob/pulse/blink.

**Phase 5 — Data freshness (audit #6 fetch-once)**
`refreshData()` + 90s poll + soft sprite merge + change-diffed DOM re-render.
✅ *Accept:* editing fixture state.json and waiting 90s updates canvas without reload; sprite mid-walk survives refresh in place; no overlapping fetches (single in-flight guard).

**Phase 6 — Visual quality (P3 #11–15)**
Font floors, 44px targets, shadow 4px, focus-within cards, timeline hierarchy (below).
Timeline hierarchy (audit #14): rows sorted with visual weight classes — `ci` with non-success conclusion = tangerine left 4px border + bold kind; agent rows = violet border; others neutral. Time pill only on hover/recent (<1h), repo pill remains but neutral gray for non-agent rows.
✅ *Accept:* 0 sub-12px nodes, 0 sub-44px targets (programmatic scan); shadow-gutter screenshot check; error CI row visibly distinct at a glance (test with fixture).

---

## 8. REJECT / ADAPT list (research items)

| # | item | verdict | reason |
|---|---|---|---|
| 1 | diegetic per-state encoding | **ADOPT** (as §2a) | directly fixes defects 2/3/6 |
| 2 | Imhof 8-position labels + leader line + flash | **ADOPT** | fixes defect 4; leader-line fallback kept |
| 3 | cutaway roofs + landmarks | **ADAPT** — full house-geometry roofs rejected; single roof plane at alpha 0.15 only, landmarks kept | full cutaway is heavy draw code for a 7-room scene; landmark does the identification work |
| 4 | precomputed tile paths + uniform tweens | **ADOPT** | replaces buggy hypot lerp |
| 5 | ResizeObserver + DPR backing store | **ADOPT** (DPR part already correct in repo — keep, don't rewrite) | fixes defect 10 |
| 6 | density tiers by container width | **ADAPT** — agent-capping (<480: max 6) adopted; side-panel-vs-chip made conditional, not tier-mandated | capping risks hiding real agents; mitigated by `+N more` chip with active-first priority |
| 7 | btop-style HUD chip strip | **ADOPT** | solves precision-numbers-on-canvas and screen-reader gap simultaneously |
| 8 | three-face path shading | **ADOPT** (simplified to rooms + desks + sprite bodies; no spritesheet) | zero assets, cheap |
| 9 | reduced-motion teleport+crossfade | **ADOPT** with addition (static path trace kept) | repo already honors the media query; extend, don't duplicate |
| 10 | bottom sheet with horizontal stage timeline | **ADOPT** | fixes zero-interactivity + separates time from space (§2c) |

Rejected sub-ideas within adopted items: permanent room text at Tier S/M (replaced by landmarks); fixed 60vh canvas (replaced by aspect-ratio); violet for anything besides active/attention; blink animation for `done` (single flash + settle instead — done is a terminal state, not attention).
