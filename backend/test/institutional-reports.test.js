import test from 'node:test'
import assert from 'node:assert/strict'
import fs from 'node:fs'

const read=path=>fs.readFileSync(new URL(path,import.meta.url),'utf8')
// The Reports screen is split across the dashboard shell, the Overview and the Deeper analysis page.
const reportPages=()=>['InstitutionalReportsDashboard','ReportsOverview','DeeperAnalysis'].map(name=>read(`../../src/modules/reports/pages/${name}.tsx`)).join(String.fromCharCode(10))
const app=read('../src/app.js')+'\n'+read('../src/reports/report-routes.js')
const service=read('../src/reports/institutional-intelligence.js')
const frontend=read('../../src/modules/reports/ReportsModule.tsx')
const dashboard=reportPages()+'\n'+read('../../src/modules/reports/components/ExecutiveVisuals.tsx')+'\n'+read('../../src/modules/reports/components/EarlyWarningAnalytics.tsx')+'\n'+read('../../src/modules/reports/components/EvidenceDrilldown.tsx')+'\n'+read('../../src/modules/reports/components/TrendIntelligence.tsx')+'\n'+read('../../src/modules/reports/utils/reportFormatting.ts')
const css=read('../../src/institutional-reports.css')
const overviewCharts=['DeliveryChart','StageDonut','DeadlinesChart','WorkloadChart'].map(name=>read(`../../src/modules/reports/components/charts/${name}.tsx`)).join(String.fromCharCode(10))
const reportService=read('../src/reports/report-service.js')
const scheduler=read('../src/reports/report-scheduler.js')

test('institutional intelligence is authenticated and aggregated server side',()=>{
  assert.match(app,/\/api\/report-intelligence',authenticate/)
  assert.match(service,/Promise\.all\(\[/)
  assert.match(service,/COUNT\(\*\).*average_completion_days/s)
  assert.doesNotMatch(dashboard,/api\.assignments\(|api\.research\(/)
})

test('report scope is role aware and administrators use explicit executive scope',()=>{
  assert.match(service,/const manager=isManagementRole\(user\.role\)/)
  assert.match(service,/isTeamScopeRole\(user\.role\)/)
  assert.match(service,/v\.submitted_by=\$1 OR v\.reviewer_id=\$1/)
  assert.match(service,/created_by=\$1 OR EXISTS\(SELECT 1 FROM assignment_members/)
  assert.doesNotMatch(service,/\['System Admin','Deputy Director'\]/)
  assert.match(frontend,/isManager: boolean/)
})

test('reports expose modular permission-aware analytical sections',()=>{
  for(const label of ['Overview','Research','Contributions','Completed','Reports & Exports'])assert.match(frontend,new RegExp(`"${label}"`))
  for(const view of ['Catalogue','Published','PDF export'])assert.match(dashboard,new RegExp(`'${view}'`))
  // Saved views, schedules, filing printout and consolidated packs were removed as repetitive.
  assert.doesNotMatch(dashboard,/'Saved Views & Schedules'|'Filing Printout'|ConsolidatedReportPack/)
  assert.doesNotMatch(dashboard,/reportCentreView==='PDF Studio'|reportCentreView==='Consolidated Pack'/)
  assert.doesNotMatch(frontend,/id:"PDF Studio"|id:"Report Pack"|id:"Exports"/)
  assert.match(frontend,/InstitutionalReportsDashboard/)
  assert.match(dashboard,/data\.capabilities\.people/)
})

test('executive analytics expose auditable gauges and pie-style distributions',()=>{
  assert.match(service,/completed_with_due_date/)
  assert.match(service,/completed_on_time/)
  assert.match(service,/indicatorBasis:/)
  assert.match(service,/completionRate/)
  assert.match(service,/onTimeCompletionRate/)
  assert.match(service,/researchCompletionRate/)
  assert.match(dashboard,/function Gauge/)
  assert.match(dashboard,/function Donut/)
  assert.match(dashboard,/MANAGEMENT PERFORMANCE PULSE/)
  assert.match(css,/\.institutional-gauges/)
  assert.match(css,/\.institutional-donut/)
})

test('management graphics expose lifecycle, deadline risk and workload without inventing staff scores',()=>{
  assert.match(service,/deadlineRisk/)
  assert.match(service,/lifecycle=\[/)
  assert.match(service,/Due in 8–30 days/)
  assert.match(dashboard,/function LifecycleFunnel/)
  assert.match(dashboard,/function StackedPerformance/)
  assert.match(dashboard,/Assignment lifecycle/)
  assert.match(overviewCharts,/Workload context, not a staff ranking/)
  assert.match(css,/\.institutional-funnel/)
  assert.match(css,/\.stacked-performance/)
})

test('executive visual refinement prioritises management risk and contextualises gauge evidence',()=>{
  assert.match(reportPages(),/ra-tile ra-tile-/)
  assert.match(dashboard,/Reference target ≥/)
  assert.match(dashboard,/Small evidence base/)
  assert.match(dashboard,/interpret that rate with the small evidence base in mind/)
  assert.match(css,/\.gauge-critical/)
  assert.match(css,/\.gauge-watch/)
  assert.match(css,/\.gauge-healthy/)
  assert.match(css,/\.kpi-value/)
})

test('research intelligence includes interpretation, pipeline, ageing, review and publication evidence',()=>{
  assert.match(service,/interpretation:insight/)
  assert.match(service,/researchPipeline/)
  assert.match(service,/researchAgeing/)
  assert.match(service,/average_review_days/)
  assert.match(service,/publicationTrend/)
  assert.match(dashboard,/KEY INTERPRETATION/)
})

test('attention and charts provide traceable drill down without exposing internal ids',()=>{
  assert.match(dashboard,/TRACEABLE UNDERLYING RECORDS/)
  assert.match(dashboard,/filter\(\(\[key\]\)=>!key\.endsWith\('_id'\)&&key!==\'id\'/)
  assert.match(reportPages(),/onOpenAssignment\(String\(assignmentId\)\)/)
})

test('report builder reuses governed report catalogue preview and existing export workflow',()=>{
  const catalogue=read('../../src/modules/reports/components/ReportCataloguePanel.tsx')
  assert.match(catalogue,/GOVERNED REPORT CATALOGUE/)
  assert.match(catalogue,/onOpen\(item\)/)
  assert.match(frontend,/onOpenReport=\{openReport\}/)
  assert.doesNotMatch(catalogue,/Export PDF|Export Word|Export Excel/)
})

test('institutional reports remain responsive, token based and readable',()=>{
  assert.match(css,/var\(--surface-primary\)/)
  assert.match(css,/font-size:max\(12px/)
  assert.match(css,/@media\(max-width:850px\)/)
  assert.match(css,/@media\(prefers-reduced-motion:reduce\)/)
})

test('comparative analytics use an immediately preceding equal-length period and expose transparent deltas',()=>{
  assert.match(service,/previousPeriodFilters/)
  assert.match(service,/previousTo=new Date\(from\.getTime\(\)-86400000\)/)
  assert.match(service,/comparison=previousFilters/)
  assert.match(service,/completionRate:delta\(completionRate,previousCompletionRate\)/)
  assert.match(dashboard,/PERIOD-OVER-PERIOD CHANGE/)
  assert.match(dashboard,/immediately preceding equal-length period/)
  assert.match(dashboard,/not staff scores or rankings/)
  assert.match(css,/\.trend-intelligence-grid/)
})

test('operational risk matrix uses interpretable thresholds rather than a composite staff score',()=>{
  assert.match(dashboard,/function RiskMatrix/)
  assert.match(dashboard,/overdue>=3\|\|onTime<70/)
  assert.match(dashboard,/not a composite staff score or ranking/)
  // The matrix is no longer shown in Deeper analysis.
  assert.doesNotMatch(reportPages(),/Operational risk matrix/)
  assert.match(css,/\.risk-matrix/)
  assert.match(css,/\.risk-critical/)
  assert.match(css,/\.risk-watch/)
  assert.match(css,/\.risk-healthy/)
})


test('management analytics retain trend and workload evidence while removing duplicate risk panels',()=>{
  assert.match(dashboard,/function LineTrend/)
  assert.match(dashboard,/function StackedPerformance/)
  assert.match(dashboard,/Stacked bars show workload composition, not a staff score/)
  assert.doesNotMatch(dashboard,/RiskHeatmap|TeamWorkload|RiskConcentration/)
  assert.match(css,/\.institutional-line-chart/)
  assert.match(css,/\.stacked-performance/)
  assert.doesNotMatch(css,/\.risk-heatmap/)
})

test('review turnaround trend is calculated server side and exposed as descriptive evidence',()=>{
  assert.match(service,/reviewTurnaroundTrend/)
  assert.match(service,/average_days/)
  assert.match(service,/COUNT\(\*\)FILTER\(WHERE reviewed_at IS NOT NULL\)::int reviewed/)
  assert.match(dashboard,/Reviewer turnaround trend/)
  assert.match(dashboard,/low-volume months should be interpreted cautiously/)
})


test('executive decision brief is the single priority-intervention surface',()=>{
  const brief=''
  assert.match(service,/const priorities=\[\]/)
  assert.match(service,/Reduce overdue assignment backlog/)
  assert.match(service,/Clear work awaiting review/)
  assert.match(service,/decisionSupport=/)
  assert.match(service,/bottlenecks=\[/)
  assert.doesNotMatch(dashboard,/<DecisionSupport/)
  assert.match(overviewCharts,/Deadlines coming up/)
  assert.doesNotMatch(dashboard,/Risk concentration|Management risk heatmap/)
  assert.doesNotMatch(css,/\.decision-support|\.risk-concentration/)
})

test('V6 decision priorities use transparent thresholds and actionable evidence rather than synthetic scoring',()=>{
  const brief=''
  assert.match(service,/completionRate<85/)
  assert.match(service,/pending_review_age\)>=5/)
  assert.match(service,/levelOrder=\{critical:0,watch:1,healthy:2\}/)
  assert.doesNotMatch(service,/productivityScore|performanceScore|staffScore/)
})


test('report centre provides the governed PDF Studio in one export tab', () => {
  const studio=read('../../src/modules/reports/components/ReportPdfStudio.tsx')
  assert.match(dashboard, /api\.exportReport/)
  assert.doesNotMatch(dashboard, /api\.exportReportPack/)
  assert.match(dashboard, /'PDF export'/)
  assert.doesNotMatch(dashboard, /'PDF Studio'|'Consolidated Pack'|'PDF Studio & Packs'/)
  assert.match(studio,/current authorised data scope/)
})

test('executive exports carry reporting period and filters without widening scope', () => {
  assert.match(dashboard, /\.\.\.dates,status,profile:pdfOptions\.profile/)
  assert.match(dashboard, /authorised REDESY reporting scope/)
  assert.match(dashboard, /Data current as of/)
})




test('V9 audits report exports saved views schedules and scheduled delivery outcomes',()=>{
  assert.match(reportService,/REPORT_VIEW_SAVED/)
  assert.match(reportService,/REPORT_VIEW_DELETED/)
  assert.match(app,/REPORT_SCHEDULE_CREATED/)
  assert.match(app,/REPORT_SCHEDULE_PAUSED/)
  assert.match(app,/REPORT_SCHEDULE_DELETED/)
  assert.match(scheduler,/REPORT_SCHEDULE_DELIVERED/)
  assert.match(scheduler,/REPORT_SCHEDULE_FAILED/)
  assert.match(app,/\/api\/report-governance/)
})

test('V9 exposes report assurance and read-only governance history without internal ids',()=>{
  assert.match(dashboard,/REPORT ASSURANCE/)
  assert.match(dashboard,/Evidence, scope and freshness/)
  assert.match(dashboard,/REPORT GOVERNANCE HISTORY/)
  assert.match(dashboard,/Internal entity identifiers are not displayed/)
  assert.match(dashboard,/Assurance describes the evidence available/)
  assert.match(css,/\.report-assurance/)
  assert.match(css,/\.report-governance-panel/)
})


test('V10 management pulse attributes operational risk to responsible App2 teams',()=>{
  assert.match(dashboard,/function teamRiskRows/)
  assert.match(dashboard,/Team responsibility:/)
  assert.match(dashboard,/person\.team/)
  assert.match(dashboard,/Unassigned team/)
})

test('V10 early warning uses transparent team thresholds and drill down without black box scoring',()=>{
  assert.match(dashboard,/>EARLY WARNING/)
  assert.match(dashboard,/Teams requiring management attention/)
  assert.match(dashboard,/row\.overdue>=3\|\|row\.awaiting>=5/)
  assert.match(dashboard,/no predictive black-box score is used/)
  assert.match(dashboard,/Team warning ·/)
  assert.match(css,/\.team-early-warning/)
})


test('V11 management attention names the responsible team and deadline position',()=>{
  assert.match(service,/responsible_team/)
  assert.match(service,/Unassigned team/)
  assert.match(dashboard,/Responsible team/)
  assert.match(dashboard,/attentionTeam\(item\)/)
  assert.match(dashboard,/attentionTiming\(item\.due_date\)/)
  assert.match(reportPages(),/Needs attention/)
})

test('V12 reports frontend is consolidated under a dedicated module boundary',()=>{
  const rootModule=read('../../src/ReportsModule.tsx')
  const rootDashboard=''
  assert.match(rootModule,/modules\/reports\/ReportsModule/)
  assert.match(frontend,/\.\/components\/ReportVisual/)
  assert.match(frontend,/\.\/components\/ReportTable/)
  assert.match(dashboard,/ExecutiveVisuals/)
})

test('V12 report HTTP routes are registered from the reports backend module',()=>{
  const liveApp=read('../src/app.js')
  const routes=read('../src/reports/report-routes.js')
  assert.match(liveApp,/registerReportRoutes\(app,\{validate,governedDate\}\)/)
  assert.match(routes,/export function registerReportRoutes/)
  assert.match(routes,/\/api\/report-intelligence/)
  assert.match(routes,/\/api\/report-governance/)
  assert.doesNotMatch(liveApp,/app\.get\('\/api\/report-intelligence'/)
})

test('V12 traceable evidence exposes deadline position in the modular detail drawer',()=>{
  const page=reportPages()+'\n'+read('../../src/modules/reports/components/EvidenceDrilldown.tsx')
  assert.match(page,/Deadline position/)
  assert.match(page,/attentionTiming\(row\.due_date\)/)
  assert.match(page,/Responsible team/)
})


test('V13 early warnings are directional explainable rules rather than opaque predictions',()=>{
  assert.match(service,/const earlyWarning=/)
  assert.match(service,/evidenceStrength/)
  assert.match(service,/immediately preceding equal-length period/)
  assert.match(service,/directional early warnings, not statistical forecasts or staff scores/)
  assert.match(service,/throughputGap/)
  assert.match(service,/topTeamShare/)
  assert.doesNotMatch(service,/machineLearning|predictionScore|riskScore|probabilityModel/)
})

test('V13 names the responsible team and exposes evidence action for every warning',()=>{
  assert.match(dashboard,/EXPLAINABLE EARLY WARNING/)
  assert.match(dashboard,/Responsible team/)
  assert.match(dashboard,/Evidence strength/)
  assert.match(dashboard,/Open underlying evidence/)
  assert.match(dashboard,/Likely management pressure if current patterns continue/)
  assert.match(css,/\.predictive-early-warning/)
  assert.match(css,/\.predictive-warning-grid/)
})




test('V15 benchmarks actual management indicators against explicit saved targets without staff scoring',()=>{
  const target=read('../../src/modules/reports/components/TargetManagement.tsx')
  const page=reportPages()
  assert.match(target,/EXECUTIVE BENCHMARKING & TARGET MANAGEMENT/)
  assert.match(target,/MANAGEMENT_TARGET_VIEW_NAME/)
  assert.match(target,/saveReportView/)
  assert.match(target,/Completion rate/)
  assert.match(target,/Review turnaround/)
  assert.match(target,/Overdue tolerance/)
  assert.match(target,/does not rank or score employees/)
  assert.match(page,/capabilities\.management&&<TargetManagement/)
})

test('V15 target management preserves governed persistence, variance context and drill down',()=>{
  const target=read('../../src/modules/reports/components/TargetManagement.tsx')
  const page=reportPages()
  assert.match(target,/__App2 Management Targets__/)
  assert.match(target,/Actual performance against declared management targets/)
  assert.match(target,/Open underlying evidence/)
  assert.match(target,/Comparable-period movement/)
  assert.match(target,/views\.find\(view=>view\.name===MANAGEMENT_TARGET_VIEW_NAME\)/)
  assert.match(css,/\.target-management/)
  assert.match(css,/\.target-track/)
})

test('V16 manager evidence drill-down filters authorised records without widening scope',()=>{
  const evidence=read('../../src/modules/reports/components/EvidenceDrilldown.tsx')
  const page=reportPages()
  assert.match(evidence,/Search evidence/)
  assert.match(evidence,/Responsible team/)
  assert.match(evidence,/No authorised records match the selected evidence filters/)
  assert.match(evidence,/only filters records already returned by the permission-aware Reports API/)
  assert.match(page,/EvidenceDrilldown/)
  assert.match(css,/\.evidence-drilldown-filters/)
})

test('V16 evidence drill-down opens existing assignment workspace through the Reports callback',()=>{
  const evidence=read('../../src/modules/reports/components/EvidenceDrilldown.tsx')
  const reports=read('../../src/modules/reports/ReportsModule.tsx')
  assert.match(evidence,/Open assignment workspace/)
  assert.match(evidence,/onOpenAssignment\(text\(row\.id\)\)/)
  assert.match(reports,/onOpenAssignment=\{onOpenAssignment\}/)
  assert.doesNotMatch(evidence,/api\.assignments\(|api\.research\(/)
})


test('V17 trend intelligence is a separate Reports module using existing comparable-period data',()=>{
  const trend=read('../../src/modules/reports/components/TrendIntelligence.tsx')
  const page=reportPages()
  assert.match(trend,/PERIOD-OVER-PERIOD CHANGE/)
  assert.match(trend,/data\.overview\.comparison/)
  assert.match(trend,/previous equal-length comparison period/)
  assert.match(trend,/not staff scores or rankings/)
  assert.match(page,/import TrendIntelligence from '\.\.\/components\/TrendIntelligence'/)
  assert.match(page,/<TrendIntelligence data=\{data\}/)
  assert.match(css,/\.trend-intelligence-grid/)
})

test('V17 trend drill-down preserves permission-aware evidence and explains directional movement',()=>{
  const trend=read('../../src/modules/reports/components/TrendIntelligence.tsx')
  assert.match(trend,/Open current authorised evidence/)
  assert.match(trend,/does not reconstruct historical record membership or widen/)
  assert.match(trend,/overdue.*delta<0\?'improving':'deteriorating'/s)
  assert.match(trend,/awaitingReview.*delta<0\?'improving':'deteriorating'/s)
  assert.match(trend,/completionRate/)
  assert.match(trend,/researchCompletionRate/)
})


test('V18 duplicate manager attention panel is removed while the single authorised attention view remains',()=>{
  const page=reportPages()
  const brief=''
  assert.doesNotMatch(page,/ManagerAttentionModule/)
  assert.match(page,/Needs attention/)
  assert.match(page,/Overdue or due-soon work first, then reports waiting for review/)
  assert.doesNotMatch(css,/\.manager-attention-module/)
})

test('single management attention view reuses existing evidence drill-down without a new permission path',()=>{
  const page=reportPages()
  assert.match(page,/\[\.\.\.\(data\.attention\|\|\[\]\)\]\.sort/)
  assert.doesNotMatch(page,/ManagerAttentionModule|fetch\(/)
  assert.match(page,/setDetail\(\{title,rows\}\)/)
  assert.match(page,/EvidenceDrilldown detail=\{detail\}/)
})

test('data readiness checks use complete permission-scoped records and disclose missing analysis dimensions',()=>{
  const component=read('../../src/modules/reports/components/DataQualityReadiness.tsx')
  assert.match(service,/FROM assignments a WHERE \$\{a\.sql\}/)
  assert.match(service,/FROM research_projects p WHERE \$\{p\.sql\}/)
  assert.match(service,/dataQuality:\{assignments:assignmentReadiness\.rows\[0\]/)
  assert.match(component,/Active assignments without a deadline/)
  assert.match(component,/Research records missing methodology/)
  assert.match(component,/does not currently capture structured beneficiary\/geographic disaggregation or budget\/staff-time expenditure/)
})








test('V22 contribution evidence is produced by the modular Reports backend from existing assignment task research and review records',()=>{
  const backend=read('../src/reports/institutional-intelligence.js')
  const api=read('../../src/api.ts')
  assert.match(backend,/assignment_members/)
  assert.match(backend,/assignment_tasks/)
  assert.match(backend,/research_collaborators/)
  assert.match(backend,/research_reviewers/)
  assert.match(backend,/contributions:contributions\.rows/)
  assert.match(backend,/u\.id=ANY\(\$2::uuid\[\]\)/)
  assert.match(api,/contributions: Record<string, unknown>\[\]/)
  assert.doesNotMatch(backend,/CREATE TABLE|ALTER TABLE/)
})
