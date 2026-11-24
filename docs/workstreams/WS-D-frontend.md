# WS-D — Frontend: scenario builder, live playback, history, sweeps

> Status: ☐ todo · ◐ in progress · ✅ done. Update it in the same commit as the task.

**Goal:** the user-facing side of Live Mission Playback. **Functionality and data flow first; visual polish last (D9).**
**Languages:** TypeScript, React 18, Radix Themes, Plotly. **Skills shown:** real-time data handling, state design,
typed API integration, UX, accessibility.
**Owns:** `web/**` (including `package.json` and the eslint/vitest config).

## Depends on
| Needs | From | Until it's on `main` |
|---|---|---|
| API contract (B3, B6, B7, B9, B10) | WS-B brief, "API contract" section | Typed fixtures in `web/src/api/fixtures/`, plus a fake `EventSource` that replays fixture frames |
| B7 SSE stream | WS-B | Fixture replay drives D3–D5 |
| A4 defaults / A7 N agents | WS-A via `/presets` | Fixture presets |

## Provides
| ID | Interface | Used by |
|---|---|---|
| D0 | `npm run lint`, `npm run test`, `npm run build` (keep these names stable) | C3 CI |
| D2 | Migration off legacy `/simulation` | B13 removal |

## Starting point (as cloned)
`SimulateForm.tsx` hardcodes Body1/Body2 (~200 duplicated lines). `App.tsx` fetches only the latest run, after it
finishes. No loading or error states. Dead `agentId == "time"` check. Form mass 0.0123 vs backend 0.123.
*Phase 0 (done):* API base URL comes from `VITE_API_URL` (`web/src/config.ts`).

## Tasks
| Phase | ID | Task | Acceptance criteria | Status |
|---|---|---|---|---|
| 1 | D0 | eslint + typescript-eslint, vitest + Testing Library, `lint`/`test`/`build` scripts. Run `npm audit fix` (non-breaking) and drop `lodash` if the builder no longer needs it | All three pass locally. `npm audit --audit-level=high` reports 0 (baseline 24, see WS-C) | ☐ |
| 1 | D1 | `web/src/api/`: typed client mirroring the contract, `Problem` errors, fixtures | No `fetch` outside `api/` | ☐ |
| 1 | D2 | N-agent scenario builder: add/remove/rename agents, Vec3 inputs, mass, iterations, seed, load a preset | 1..32 agents. Server 422s shown inline. Keyboard-only usable | ☐ |
| 2 | D3 | `useRunStream(runId)`: `EventSource`, dedupe by `seq`, per-agent buffers (refs, not state), reconnect | Survives an API restart mid-run without gaps | ☐ |
| 2 | D4 | `usePlaybackClock`: rAF cursor, play/pause, 0.25×–8×, scrub, follow-live. Fetches `/frames` past the buffer | One clock drives every chart | ☐ |
| 2 | D5 | Playback view: 3D trajectories + moving head marker, time-series panels, `aria-live` run status | Smooth at 8 agents × 5000 steps (downsample with `stride`) | ☐ |
| 3 | D6 | Run history at `/runs`, deep links at `/runs/:id` | Empty, loading and error states | ☐ |
| 3 | D7 | Compare two runs on a shared clock | Both stay in sync | ☐ |
| 3 | D8 | Sweep UI: `param_path` + values → small multiples + summary metric | Uses `stats` when present | ☐ |
| 3 | D9 | Visual polish + a11y pass (axe) + responsive | No axe violations on the main views | ☐ |

## Evidence
| Date | Commit | Metric | Command | Value |
|---|---|---|---|---|

## Handoffs
—

## Do not
Poll on a timer, keep long runs in React state, add a state library, call `fetch` outside `web/src/api/`, or style before D3–D5 work end-to-end.
