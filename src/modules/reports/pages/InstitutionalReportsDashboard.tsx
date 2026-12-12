import {useEffect,useMemo,useState} from 'react'
import type {ReactNode} from 'react'
import App2Tabs from '../../../components/App2Tabs'
import {whyDisabled} from '../../../components/whyDisabled'
import {api,type InstitutionalIntelligence,type ReportDefinition,type ReportGovernance} from '../../../api'
import type {IntelligenceTab,ReportCentreView} from '../types'
import {attentionTeam,attentionTiming,detailValue,periods,title} from '../utils/reportFormatting'
import {Bars,LineTrend,Donut,Insight} from '../components/ExecutiveVisuals'
import EvidenceDrilldown from '../components/EvidenceDrilldown'
import TeamMemberCoverageModule from '../components/TeamMemberCoverageModule'
import ContributionTimelineModule from '../components/ContributionTimelineModule'
import TeamContributionComparisonModule from '../components/TeamContributionComparisonModule'
import TeamCapacityModule from '../components/TeamCapacityModule'
import DeadlineRiskBalanceModule from '../components/DeadlineRiskBalanceModule'
import DeliveryQualitySummaryModule from '../components/DeliveryQualitySummaryModule'
import ReportsFinalNavigator from '../components/ReportsFinalNavigator'
import ManagementFilingReports from '../components/ManagementFilingReports'
import ReportPdfStudio,{type PdfReportProfile,type PdfPaperSize} from '../components/ReportPdfStudio'
import ConsolidatedReportPack from '../components/ConsolidatedReportPack'
import ReportAutomationManager from '../components/ReportAutomationManager'
import ReportsOverview from './ReportsOverview'
import DeeperAnalysis from './DeeperAnalysis'
import '../styles/report-centre.css'

export default function InstitutionalReportsDashboard({token,tab,catalogue,reportCentreView,onReportCentreView,reportCataloguePanel,onOpenReport,onOpenAssignment}:{token:string;tab:IntelligenceTab;catalogue:ReportDefinition[];reportCentreView:ReportCentreView;onReportCentreView:(view:ReportCentreView)=>void;reportCataloguePanel:ReactNode;onOpenReport:(report:ReportDefinition)=>void;onOpenAssignment:(id:string)=>void}){
  const [data,setData]=useState<InstitutionalIntelligence|null>(null),[error,setError]=useState(''),[loading,setLoading]=useState(true)
  const [period,setPeriod]=useState('Quarter'),[from,setFrom]=useState(''),[to,setTo]=useState(''),[workType,setWorkType]=useState('All'),[status,setStatus]=useState('All')
  const [detail,setDetail]=useState<{title:string;rows:Record<string,unknown>[]} | null>(null)
  const [studioReportKey,setStudioReportKey]=useState('executive-performance-overview')
  const [exporting,setExporting]=useState<'pdf'|'docx'|'xlsx'|''>(''),[exportMessage,setExportMessage]=useState('')
  const [governance,setGovernance]=useState<ReportGovernance|null>(null)
  const [deeper,setDeeper]=useState(false)
  const load=async(next:{period?:string}={})=>{const chosen=next.period??period;setLoading(true);setError('');try{const dates=chosen==='Custom'?{from,to}:periods[chosen]();setData(await api.reportIntelligence(token,{...dates,workType,status}))}catch(value){setError(value instanceof Error?value.message:'Reporting intelligence could not be loaded.')}finally{setLoading(false)}}
  const choosePeriod=(value:string)=>{setPeriod(value);if(value!=='Custom')void load({period:value})}
  useEffect(()=>{if(tab!=='Overview')setDeeper(false)},[tab])
  useEffect(()=>{void load()},[token])
  useEffect(()=>{api.reportGovernance(token).then(setGovernance).catch(()=>setGovernance(null))},[token,data?.generatedAt])
  const attention=useMemo(()=>data?.attention||[],[data])
  if(loading&&!data)return <div className="institutional-loading">Loading reports and analytics…</div>
  if(error)return <div className="report-error">{error}<button type="button" onClick={()=>void load()}>Retry</button></div>
  if(!data)return null
  const filters=<form className="institutional-filter" onSubmit={event=>{event.preventDefault();void load()}}><label>Period<select value={period} onChange={event=>setPeriod(event.target.value)}><option>Month</option><option>Quarter</option><option>Year</option><option>Custom</option></select></label>{period==='Custom'&&<><label>From<input type="date" value={from} onChange={event=>setFrom(event.target.value)}/></label><label>To<input type="date" value={to} onChange={event=>setTo(event.target.value)}/></label></>}<label>Work type<select value={workType} onChange={event=>setWorkType(event.target.value)}><option>All</option><option>Assignments</option><option>Tasks</option><option>Research</option></select></label><label>Status<select value={status} onChange={event=>setStatus(event.target.value)}><option>All</option><option>Active</option><option>Completed</option><option>Awaiting Review</option><option>Changes Requested</option><option>Overdue</option></select></label><button>Apply</button></form>
  const basis=<p className="institutional-basis">Data current as of <strong>{detailValue('generated_at',data.generatedAt)}</strong> · Based on {data.basis.assignments} assignments, {data.basis.research} research records and {data.basis.publishedReports} published reports · Scope: {data.scope.type.replaceAll('_',' ')}</p>
  const deadlineRows=(bucket:string)=>data.overview.records.filter(item=>{const completed=item.status==='Completed',due=item.due_date?new Date(String(item.due_date)):null,now=new Date();if(bucket==='Completed')return completed;if(completed)return false;if(bucket==='No due date')return !due;if(!due)return false;const days=Math.ceil((due.getTime()-now.getTime())/86400000);if(bucket==='Overdue')return days<0;if(bucket==='Due in 7 days')return days>=0&&days<=7;if(bucket==='Due in 8–30 days')return days>=8&&days<=30;if(bucket==='Beyond 30 days')return days>30;return false})
  const pdfStudioReports=catalogue.filter(report=>report.available)
  const periodLabel=period==='Custom'?'In selected period':`This ${period.toLowerCase()}`
  const reportCentreViews:ReportCentreView[]=['Catalogue','Published',...(data.capabilities.reportBuilder?['Saved Views & Schedules' as const]:[]),'PDF Studio & Packs','Filing Printout']
  const exportManagementReport=async(pdfOptions:{profile:PdfReportProfile;title:string;paperSize:PdfPaperSize})=>{
    const report=catalogue.find(item=>item.key===studioReportKey)
    if(!report||!report.available){setExportMessage('Select an available governed report before exporting.');return}
    setExporting('pdf');setExportMessage('')
    try{
      const dates=period==='Custom'?{from,to}:periods[period]()
      await api.exportReport(token,report.key,'pdf',{...dates,status,profile:pdfOptions.profile,title:pdfOptions.title,paperSize:pdfOptions.paperSize})
      setGovernance(await api.reportGovernance(token));setExportMessage('PDF prepared using the authorised APP2 reporting scope.')
    }catch(value){setExportMessage(value instanceof Error?value.message:'PDF could not be prepared.')}finally{setExporting('')}
  }
  const exportReportPack=async(reportKeys:string[],options:{title:string;paperSize:'A4'|'Letter'})=>{
    if(!reportKeys.length){setExportMessage('Select at least one available report.');return}
    setExporting('pdf');setExportMessage('')
    try{
      const dates=period==='Custom'?{from,to}:periods[period]()
      await api.exportReportPack(token,reportKeys,{...options,filters:{...dates,status}})
      setGovernance(await api.reportGovernance(token));setExportMessage('Consolidated PDF prepared using each report’s authorised APP2 scope.')
    }catch(value){setExportMessage(value instanceof Error?value.message:'Consolidated report pack could not be prepared.')}finally{setExporting('')}
  }
  return <section className="institutional-intelligence">{tab!=='Reports & Exports'&&tab!=='Overview'&&<>{filters}{basis}</>}
    {tab==='Reports & Exports'&&<section className="report-centre"><App2Tabs idPrefix="reports-centre" className="report-centre-tabs" ariaLabel="Report centre sections" activeTab={reportCentreView} items={reportCentreViews.map(view=>({id:view,label:view,panelId:`reports-centre-panel-${view.toLowerCase().replace(/[^a-z0-9]+/g,'-')}`}))} onChange={onReportCentreView}/><div id={`reports-centre-panel-${reportCentreView.toLowerCase().replace(/[^a-z0-9]+/g,'-')}`} role="tabpanel" aria-labelledby={`reports-centre-tab-${reportCentreView.toLowerCase().replace(/[^a-z0-9]+/g,'-')}`}>{reportCentreView==='Catalogue'?reportCataloguePanel:reportCentreView==='Published'?null:<>{filters}{basis}</>}
      {reportCentreView==='PDF Studio & Packs'&&<><div className="report-studio-pack-grid"><ReportPdfStudio reports={pdfStudioReports} data={data} reportKey={studioReportKey} onReportChange={setStudioReportKey} period={period} from={from} to={to} exporting={exporting==='pdf'} exportMessage="" onExport={options=>void exportManagementReport(options)}/><ConsolidatedReportPack reports={pdfStudioReports} periodLabel={period==='Custom'?`${from||'Start date'} to ${to||'End date'}`:period} exporting={exporting==='pdf'} message="" onExport={(keys,options)=>void exportReportPack(keys,options)}/></div>{exportMessage&&<p role="status" className="report-centre-export-status">{exportMessage}</p>}</>}
      {reportCentreView==='Saved Views & Schedules'&&data.capabilities.reportBuilder&&<ReportAutomationManager token={token} reports={catalogue} filters={{...data.filters,period}}/>}
      {reportCentreView==='Filing Printout'&&<ManagementFilingReports data={data} onOpenAssignment={onOpenAssignment}/>}
      {reportCentreView==='Published'&&<PublishedReports rows={data.published}/>}
    </div></section>}
    {tab==='Overview'&&<>
      <div className="ra-toolbar">
        <label className="ra-period"><select value={period} onChange={event=>choosePeriod(event.target.value)} aria-label="Period"><option value="Month">This month</option><option value="Quarter">This quarter</option><option value="Year">This year</option><option value="Custom">Custom dates</option></select></label>
        {period==='Custom'&&<form className="ra-custom-dates" onSubmit={event=>{event.preventDefault();void load()}}><label>From<input type="date" value={from} onChange={event=>setFrom(event.target.value)}/></label><label>To<input type="date" value={to} onChange={event=>setTo(event.target.value)}/></label><button type="submit">Apply</button></form>}
        <p className="ra-basis">{loading?'Updating…':<>Data as of {detailValue('generated_at',data.generatedAt)} · {data.basis.assignments} assignment{data.basis.assignments===1?'':'s'}, {data.basis.research} research project{data.basis.research===1?'':'s'}</>}</p>
        <details className="ra-options"><summary>Options</summary><form onSubmit={event=>{event.preventDefault();void load();event.currentTarget.closest('details')?.removeAttribute('open')}}><label>Work type<select value={workType} onChange={event=>setWorkType(event.target.value)}><option>All</option><option>Assignments</option><option>Tasks</option><option>Research</option></select></label><label>Status<select value={status} onChange={event=>setStatus(event.target.value)}><option>All</option><option>Active</option><option>Completed</option><option>Awaiting Review</option><option>Changes Requested</option><option>Overdue</option></select></label><button type="submit">Apply</button></form></details>
        <button type="button" className="ra-export" disabled={exporting==='pdf'} title={whyDisabled(exporting==='pdf',[true,'A PDF is being prepared'])} onClick={()=>void exportManagementReport({profile:'brief',title:'Reports & Analytics overview',paperSize:'A4'})}>{exporting==='pdf'?'Preparing PDF…':'Export PDF'}</button>
      </div>
      {exportMessage&&<p role="status" className="ra-export-status">{exportMessage}</p>}
      {deeper
        ?<DeeperAnalysis token={token} data={data} governance={governance} onOpen={(title,rows)=>setDetail({title,rows})} onBack={()=>setDeeper(false)}/>
        :<ReportsOverview data={data} periodLabel={periodLabel} onOpen={(title,rows)=>setDetail({title,rows})} onOpenAssignment={onOpenAssignment} onDeeperAnalysis={()=>setDeeper(true)}/>}
    </>}
    {tab==='Research'&&<><div className="institutional-kpis research">{Object.entries(data.overview.kpis).slice(8).filter(([key])=>key!=='onTrack').map(([key,value])=><button type="button" key={key}><span>{title(key)}</span><strong>{value}</strong></button>)}</div><Insight>{data.research.interpretation}</Insight><div className="institutional-grid"><article><header><h3>Research pipeline</h3><p>Pie-style distribution of actual APP2 project states; no synthetic stages.</p></header><Donut rows={data.research.pipeline} centreLabel="Research" onSelect={row=>setDetail({title:`Research · ${row.label}`,rows:attention.filter(item=>item.type==='Research'&&item.status===row.label)})}/></article><article><header><h3>Research ageing</h3><p>Age of active portfolio records.</p></header><Bars rows={data.research.ageing} onSelect={row=>setDetail({title:`Research ageing · ${row.label}`,rows:attention.filter(item=>item.type==='Research')})}/></article><article><header><h3>Review outcomes</h3><p>Decision distribution with reviewer turnaround shown separately.</p></header><Donut rows={data.research.review.outcomes} centreLabel="Reviews"/><footer>Average completed review: <b>{data.research.review.average_review_days} days</b> · Pending review age: <b>{data.research.review.pending_review_age} days</b></footer></article><article><header><h3>Publication / approval trend</h3><p>Submission and approval activity over time.</p></header><LineTrend rows={data.research.publicationTrend} keys={[{key:'submitted',label:'Submitted'},{key:'approved',label:'Approved'}]}/></article><article><header><h3>Reviewer turnaround trend</h3><p>Average completed-review duration by month, with reviewed volume retained in the evidence series.</p></header><LineTrend rows={data.research.reviewTurnaroundTrend} keys={[{key:'average_days',label:'Average review days',suffix:' days'},{key:'reviewed',label:'Reviews completed'}]}/><footer>This is a descriptive workflow measure; low-volume months should be interpreted cautiously.</footer></article></div></>}
    {tab==='Contributions'&&(data.capabilities.people?<><Insight>People indicators describe workload and workflow outcomes without creating a composite productivity score or ranking staff.</Insight><ReportsFinalNavigator/><div id="reports-v25-capacity"><TeamCapacityModule people={data.people} evidence={data.teamCapacityEvidence||[]} onOpen={(title,rows)=>setDetail({title,rows})}/></div><DeadlineRiskBalanceModule people={data.people} evidence={data.teamCapacityEvidence||[]} onOpen={(title,rows)=>setDetail({title,rows})}/><DeliveryQualitySummaryModule people={data.people} contributions={data.contributions||[]} onOpen={(title,rows)=>setDetail({title,rows})}/><div id="reports-v22-coverage"><TeamMemberCoverageModule people={data.people} contributions={data.contributions||[]} onOpen={(title,rows)=>setDetail({title,rows})}/></div><div id="reports-v23-timeline"><ContributionTimelineModule token={token} people={data.people} contributions={data.contributions||[]} onOpen={(title,rows)=>setDetail({title,rows})}/></div><div id="reports-v24-comparison"><TeamContributionComparisonModule people={data.people} contributions={data.contributions||[]} previousContributions={data.previousContributions||[]} comparison={data.contributionComparison||null} onOpen={(title,rows)=>setDetail({title,rows})}/></div><div className="institutional-table-wrap"><table><thead><tr>{['Officer','Team','Active Work','Completed','Overdue','Research Active','Awaiting Review','On-Time Rate','Reports authored','Reports co-authored','Task reports used'].map(value=><th key={value}>{value}</th>)}</tr></thead><tbody>{data.people.map((person,index)=><tr key={String(person.id||index)} onClick={()=>setDetail({title:String(person.name),rows:[person]})}><td><button type="button">{String(person.name)}</button></td><td>{String(person.team||'—')}</td><td>{String(person.active_work)}</td><td>{String(person.completed)}</td><td>{String(person.overdue)}</td><td>{String(person.research_active)}</td><td>{String(person.awaiting_review)}</td><td>{String(person.on_time_rate)}%</td><td>{String(person.reports_authored??0)}</td><td>{String(person.reports_coauthored??0)}</td><td>{String(person.task_reports_credited??0)}</td></tr>)}</tbody></table></div></>:<section className="my-contributions"><header><small>AUTHORISED PERSONAL SCOPE</small><h3>My contributions</h3></header><div>{(data.contributions||[]).map((row,index)=><article key={String(row.id||index)}><strong>{String(row.title||row.assignment_title||row.research_title||'Contribution')}</strong><span>{String(row.type||row.contribution_type||'Work contribution')}</span><b>{String(row.status||row.state||'Recorded')}</b></article>)}{!data.contributions?.length&&<p>No contribution records are available for this period.</p>}</div></section>)}
    {detail&&<EvidenceDrilldown detail={detail} onClose={()=>setDetail(null)} onOpenAssignment={onOpenAssignment}/>}
  </section>
}

function PublishedReports({rows}:{rows:InstitutionalIntelligence['published']}){
  if(!rows.length)return <p className="ra-quiet">No reports have been published in your scope yet.</p>
  return <div className="institutional-table-wrap"><table><thead><tr>{['Title','Report Type','Generated By','Approved By','Approval Date','Published Date','Audience','Status'].map(value=><th key={value}>{value}</th>)}</tr></thead><tbody>{rows.map((report,index)=><tr key={String(report.id||index)}><td>{String(report.title)}</td><td>{String(report.report_type||'Institutional Report')}</td><td>{String(report.generated_by||'—')}</td><td>{String(report.approved_by||'—')}</td><td>{report.approval_date?new Date(String(report.approval_date)).toLocaleDateString('en-KE'):'—'}</td><td>{new Date(String(report.published_date)).toLocaleDateString('en-KE')}</td><td>{String(report.audience||'Internal')}</td><td><b>{String(report.status)}</b></td></tr>)}</tbody></table></div>
}
