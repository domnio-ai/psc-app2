# Reports & Analytics redesign

Date: 2026-12-11 · Branch: `feature/reports-analytics-redesign` (off `design/app2-psc-uwazi-style-2026-12-01`)

## Why

Management should understand where work stands in one look. Today the Reports screen does not do that:

- Sidebar → a counter landing page → "Open full workspace" before anything useful shows.
- The Overview is ~3,000 px tall and shows the same numbers 4–5 times (gauges, KPI strip, decision brief, pulse, attention list).
- Four gauges show a red "Needs attention" at 0% when there is simply no data.
- Jargon labels ("V28 Management Decision Brief", "PRIMARY ANALYTICS").
- 7 tabs, plus an "Advanced analysis" drawer of about 12 panels.

Decision already taken: use a **chart library (Recharts)** in place of the hand-made SVG charts in `components/ExecutiveVisuals.tsx`.

## Scope

Frontend only. Every number comes from the existing `GET /api/report-intelligence` (`api.reportIntelligence`, type `InstitutionalIntelligence`). No backend or migration changes.

## Target Overview (one screen)

```
[← Back to Dashboard]  REPORTS & ANALYTICS        [This quarter ▾]  [Export PDF]  [Options ▾]
Data as of 11 Dec 2026, 14:05 · 42 assignments, 9 research projects · Your team

┌ On track 12 ▲2 ┐┌ Overdue 3 ▼1 ┐┌ Awaiting review 4 ┐┌ Completed this quarter 9 ▲3 ┐   each opens its list
┌ Delivery over time ─────────────────────┐┌ Where work is now ───────────┐
│ bars per month: New vs Completed        ││ donut: Not started → Done    │
└─────────────────────────────────────────┘└──────────────────────────────┘
┌ Deadlines coming up ────────────────────┐┌ Team workload ───────────────┐
│ Overdue · This week · 2 weeks · Later   ││ per officer: done/active/late│
└─────────────────────────────────────────┘└──────────────────────────────┘
┌ Needs your decision ── top 5, each with [Open] ── "See all (n)" ─────────────┐
Deeper analysis →
```

### Tiles

| Tile | Value | Change vs previous period | Opens |
|---|---|---|---|
| On track | counted from `overview.records`: status not Completed or Ready for Review, and not past due (`kpis.active − kpis.overdue` would be wrong: `overdue` also counts past-due items awaiting review) | — | those records |
| Overdue | `kpis.overdue` | `comparison.deltas.overdue` (down is good) | overdue records |
| Awaiting review | `kpis.awaitingReview` | `comparison.deltas.awaitingReview` (down is good) | status = Ready for Review |
| Completed this period | `kpis.completed` | `comparison.deltas.completed` | completed records |

Tiles open the existing `EvidenceDrilldown` with the same filters the current KPI buttons use. The arrow shows direction and a word ("2 more than last quarter"), never colour alone.

### Charts

| Chart | Form | Data | Click |
|---|---|---|---|
| Delivery over time | grouped bars per month, 2 series | `overview.completionTrend` (`created` → "New", `completed`) | month → records of that month |
| Where work is now | donut, 4 ordered stages | derived from `overview.lifecycle` + `kpis` (below) | stage → its records |
| Deadlines coming up | horizontal bars | `overview.deadlineRisk`, regrouped: Overdue · Due in 7 days · Due in 8–30 days · Beyond 30 days (No due date shown as a footnote count) | bucket → records (existing `deadlineRows`) |
| Team workload | stacked horizontal bars per officer: Completed / Active / Overdue | `people` (managers only; staff see "My work" instead) | officer → their records |

"Where work is now" stages are mutually exclusive and come from fields already returned:

- Not started = `lifecycle[Created] − lifecycle[Started]`
- In progress = `lifecycle[Started] − lifecycle[Reached review]`
- Awaiting review = `kpis.awaitingReview`
- Completed = `kpis.completed`

Overdue is a deadline state, not a stage; it lives in the tile and the deadlines chart. (The step model Brief → Close is on `claude/magical-heisenberg-9f52ca` and not on the base yet; when it lands, the donut can switch to steps with the same ramp extended.)

### Needs your decision

The top 5 of `attention`, sorted by due date: reason, title, team, due date in words ("3 days overdue"), and `[Open]`. "See all (n)" opens the full list in the drill-down. This replaces the Management Decision Brief, Performance Pulse and the 8-row attention list.

### Empty and thin data

- A chart with fewer than 2 non-zero points (trend) or a total of 0 (donut, bars) shows "Not enough data yet" in grey text, with the chart outline. It never shows red or 0%.
- The four rate gauges are removed from the Overview. Their rates appear in Deeper analysis as plain numbers with their basis ("7 of 9 completed on time"), or "—" when the denominator is 0.

## Tabs

7 → 5:

| New tab | Contains |
|---|---|
| Overview | the screen above |
| Research | current Research tab, charts moved to Recharts |
| Team | current "Team / Contributions" (staff: "My work") |
| Work plan & recommendations | current Work plan + Recommendations, as two sections |
| Reports & exports | current Reports & Exports, plus the Published list |

**Deeper analysis** is one link at the bottom of the Overview. It opens a page holding the current Advanced analysis panels, unchanged for now (assurance, data quality, trends, early warning, forecast, targets, follow-up, risk matrix).

## Entry and naming

- The Reports & Analytics sidebar item opens the Overview directly: remove it from `SIDEBAR_DASHBOARD_SCREENS` in `src/App.tsx`.
- Plain words: "Reports & Analytics", "Needs your decision", "Deeper analysis". No version numbers or "PRIMARY ANALYTICS" eyebrows.
- The period picker becomes one control in the header: This month · This quarter · This year · Custom. Work type and status filters move into "Options ▾".

## Charts: library and rules

- **Recharts**, imported only from a new `components/charts/` folder and loaded with the Reports screen (`React.lazy`), so other screens don't pay for it.
- Validated with the dataviz validator (2026-12-11, light surface `#ffffff`):
  - **Two series** (New vs Completed): `#257de0`, `#f47230`. PASS; orange is 2.88:1 against white, so bars carry direct value labels on hover and every chart has a "Show as table" toggle.
  - **Ordered stages** (Not started → Completed): `#84b9f3`, `#519ced`, `#2370cd`, `#0f4a96` (ramp steps 250/350/500/650). PASS with `--ordinal`. This replaces the earlier six-step ramp that failed the adjacent-lightness check.
  - **Status** (overdue / due soon / fine): critical `#dc3c3d`, warning `#fbb315`, good `#0aac23`, always with a text label.
  - Dark mode: not in scope; the app has no dark theme for Reports today.
- Hover tooltip on every chart; a legend when there are 2 or more series; one y-axis only; thin bars with 4 px rounded ends; 2 px gap between stacked segments.

## Files

- New: `src/modules/reports/pages/ReportsOverview.tsx`, `src/modules/reports/components/charts/` (`DeliveryChart`, `StageDonut`, `DeadlinesChart`, `WorkloadChart`, `ChartCard` with the empty state and table toggle), `src/modules/reports/pages/DeeperAnalysis.tsx`.
- Changed: `InstitutionalReportsDashboard.tsx` (Overview body replaced, Research charts swapped), `ReportsModule.tsx` and `types.ts` (5 tabs), `src/App.tsx` (direct entry), `report-centre.css`.
- Retired once nothing imports them: the hand-made charts in `ExecutiveVisuals.tsx` (`Bars`, `LineTrend`, `Donut`, `Gauge`, `StackedPerformance`).

## Testing

- `npm run build` and the existing unit tests pass.
- New e2e test: the Overview shows the four tiles and four charts; with an empty data set it shows "Not enough data yet" and no red 0%; clicking a tile opens its list.
- Look at it in the browser with sample data, at desktop and laptop widths.

## Build order

1. Add Recharts; build `ChartCard` and the four charts.
2. Build the Overview and switch the sidebar to open it directly.
3. Reduce tabs to 5 and move the advanced panels behind Deeper analysis.
4. Move the Research charts to Recharts; retire unused hand-made charts.
5. e2e test and a visual check.
