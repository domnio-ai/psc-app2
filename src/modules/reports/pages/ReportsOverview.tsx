import type {InstitutionalIntelligence} from '../../../api'
import '../styles/reports-analytics.css'
import {attentionTeam,attentionTiming} from '../utils/reportFormatting'
import DeliveryChart from '../components/charts/DeliveryChart'
import StageDonut,{type Stage} from '../components/charts/StageDonut'
import DeadlinesChart,{type DeadlineBucket} from '../components/charts/DeadlinesChart'
import WorkloadChart,{type WorkloadPerson} from '../components/charts/WorkloadChart'

type Row=Record<string,unknown>
type Open=(title:string,rows:Row[])=>void

const DECISION_LIMIT=5

const isCompleted=(row:Row)=>row.status==='Completed'
const isAwaitingReview=(row:Row)=>row.status==='Ready for Review'
const dueDays=(row:Row)=>{
  if(!row.due_date)return null
  const due=new Date(String(row.due_date));if(Number.isNaN(due.getTime()))return null
  due.setHours(0,0,0,0);const today=new Date();today.setHours(0,0,0,0)
  return Math.round((due.getTime()-today.getTime())/86400000)
}
const isOverdue=(row:Row)=>{const days=dueDays(row);return !isCompleted(row)&&days!==null&&days<0}
const isOnTrack=(row:Row)=>!isCompleted(row)&&!isAwaitingReview(row)&&!isOverdue(row)

/** The one-screen Reports & Analytics overview: four tiles, four charts and the top items needing a decision. */
export default function ReportsOverview({data,periodLabel,onOpen,onOpenAssignment,onDeeperAnalysis}:{data:InstitutionalIntelligence;periodLabel:string;onOpen:Open;onOpenAssignment:(id:string)=>void;onDeeperAnalysis:()=>void}){
  const {kpis,records,comparison}=data.overview
  const openTasks=data.overview.openTasks||[]
  const overdueTasks=data.overview.overdueTasks||[]
  const reviewQueue=data.overview.reviewQueue||[]
  /** Assignments and their open tasks: the work that has deadlines. */
  const deadlineWork=[...records,...openTasks]
  const lifecycle=Object.fromEntries(data.overview.lifecycle.map(item=>[item.label,Number(item.value||0)]))
  const notStarted=Math.max(0,(lifecycle['Created']||0)-(lifecycle['Started']||0))
  const inProgress=Math.max(0,(lifecycle['Started']||0)-(lifecycle['Reached review']||0))
  const stages:Stage[]=[
    {label:'Not started',value:notStarted},
    {label:'In progress',value:inProgress},
    {label:'Report under review',value:Number(kpis.awaitingReview||0)},
    {label:'Completed',value:Number(kpis.completed||0)},
  ]
  const stageRows=(label:string)=>label==='Not started'?records.filter(row=>row.status==='Not Started'):label==='In progress'?records.filter(row=>!isCompleted(row)&&!isAwaitingReview(row)&&row.status!=='Not Started'):label==='Report under review'?records.filter(isAwaitingReview):records.filter(isCompleted)

  const bucketRows=(key:string)=>deadlineWork.filter(row=>{
    if(isCompleted(row))return false
    const days=dueDays(row);if(days===null)return false
    if(key==='Overdue')return days<0
    if(key==='Due in 7 days')return days>=0&&days<=7
    if(key==='Due in 8–30 days')return days>=8&&days<=30
    return days>30
  })
  const buckets:DeadlineBucket[]=[
    {key:'Overdue',label:'Overdue',value:bucketRows('Overdue').length},
    {key:'Due in 7 days',label:'This week',value:bucketRows('Due in 7 days').length},
    {key:'Due in 8–30 days',label:'Next 30 days',value:bucketRows('Due in 8–30 days').length},
    {key:'Beyond 30 days',label:'Later',value:bucketRows('Beyond 30 days').length},
  ]
  const noDueDate=deadlineWork.filter(row=>!isCompleted(row)&&dueDays(row)===null).length

  const people:WorkloadPerson[]=data.capabilities.people?data.people.map((person,index)=>{
    const overdue=Number(person.overdue||0),active=Number(person.active_work||0)
    return {id:String(person.id||index),name:String(person.name||'Unnamed officer'),completed:Number(person.completed||0),onTime:Math.max(0,active-overdue),overdue,source:person}
  }):[]

  // Overdue and due-soon work first (earliest first), then reviews waiting the longest.
  const decisions=[...(data.attention||[])].sort((a,b)=>{
    const ra=a.kind==='review'?1:0,rb=b.kind==='review'?1:0
    if(ra!==rb)return ra-rb
    const da=a.due_date?new Date(String(a.due_date)).getTime():Number.MAX_SAFE_INTEGER
    const db=b.due_date?new Date(String(b.due_date)).getTime():Number.MAX_SAFE_INTEGER
    return da-db
  })

  const tiles:{key:string;label:string;value:number;delta?:number;lowerIsBetter?:boolean;tone:string;rows:()=>Row[]}[]=[
    {key:'onTrack',label:'On track',value:Number(kpis.onTrack??records.filter(isOnTrack).length),tone:'good',rows:()=>records.filter(isOnTrack)},
    {key:'overdue',label:'Overdue',value:Number(kpis.overdue||0)+overdueTasks.length,delta:undefined,lowerIsBetter:true,tone:'critical',rows:()=>[...records.filter(isOverdue),...overdueTasks]},
    {key:'awaitingReview',label:'Awaiting review',value:reviewQueue.length,delta:undefined,lowerIsBetter:true,tone:'warning',rows:()=>reviewQueue},
    {key:'completed',label:`Completed ${periodLabel.toLowerCase()}`,value:Number(kpis.completed||0),delta:comparison?.deltas.completed,tone:'neutral',rows:()=>records.filter(isCompleted)},
  ]

  return <div className="ra-overview">
    <section className="ra-tiles" aria-label="Headline figures">
      {tiles.map(tile=><button type="button" key={tile.key} className={`ra-tile ra-tile-${tile.tone}`} onClick={()=>onOpen(tile.label,tile.rows())}>
        <span className="ra-tile-label">{tile.label}</span>
        <strong className="ra-tile-value">{tile.value}</strong>
        <Change value={tile.delta} lowerIsBetter={tile.lowerIsBetter} hasComparison={Boolean(comparison)}/>
        <span className="ra-tile-more">View list →</span>
      </button>)}
    </section>

    <section className="ra-grid" aria-label="Charts">
      <DeliveryChart rows={data.overview.completionTrend}/>
      <StageDonut stages={stages} onSelect={stage=>onOpen(stage.label,stageRows(stage.label))}/>
      <DeadlinesChart buckets={buckets} noDueDate={noDueDate} onSelect={bucket=>onOpen(`Due: ${bucket.label}`,bucketRows(bucket.key))}/>
      {data.capabilities.people
        ?<WorkloadChart people={people} onSelect={person=>onOpen(person.name,[person.source])}/>
        :<MyWork records={records}/>}
    </section>

    <section className="ra-card ra-decisions" aria-labelledby="ra-decisions-title">
      <header className="ra-card-head">
        <div><h3 id="ra-decisions-title">Needs attention</h3><p>Overdue or due-soon work first, then reports waiting for review</p></div>
        {decisions.length>DECISION_LIMIT&&<button type="button" className="ra-link-button" onClick={()=>onOpen('Needs your decision',decisions)}>See all ({decisions.length})</button>}
      </header>
      {decisions.length?<ol>{decisions.slice(0,DECISION_LIMIT).map((item,index)=>{
        const days=dueDays(item),late=days!==null&&days<0,review=item.kind==='review'
        const assignmentId=item.type==='Assignment'?item.id:item.assignment_id
        return <li key={`${String(item.type)}-${String(item.id||index)}`}>
          <span className={`ra-pill ${late?'ra-pill-critical':'ra-pill-warning'}`}>{review?'For review':late?'Overdue':'Due soon'}</span>
          <span className="ra-decision-main"><strong>{String(item.title||'Untitled')}</strong><small>{String(item.type||'Record')}{item.assignment_title?` · ${String(item.assignment_title)}`:''} · {review?String(item.owner_name||''):String(item.owner_name||attentionTeam(item))}</small></span>
          <span className={`ra-decision-due${late?' late':''}`}>{review?String(item.reason||'Waiting for review'):attentionTiming(item.due_date)}</span>
          <button type="button" className="ra-open" onClick={()=>assignmentId?onOpenAssignment(String(assignmentId)):onOpen(String(item.title||'Record'),[item])}>Open</button>
        </li>})}</ol>
        :<p className="ra-quiet">Nothing is overdue, due this week or waiting for review.</p>}
    </section>

    <button type="button" className="ra-deeper" onClick={onDeeperAnalysis}><span>Deeper analysis</span><small>Trends, early warnings, targets and data quality</small><em aria-hidden="true">→</em></button>
  </div>
}

function Change({value,lowerIsBetter,hasComparison}:{value?:number;lowerIsBetter?:boolean;hasComparison:boolean}){
  if(!hasComparison||value===undefined||!Number.isFinite(value))return <span className="ra-change">&nbsp;</span>
  if(value===0)return <span className="ra-change">Same as last period</span>
  const up=value>0,good=lowerIsBetter?!up:up
  return <span className={`ra-change ${good?'ra-change-good':'ra-change-bad'}`}><span aria-hidden="true">{up?'▲':'▼'}</span> {Math.abs(value)} {up?'more':'fewer'} than last period</span>
}

function MyWork({records}:{records:Row[]}){
  const open=records.filter(row=>!isCompleted(row))
  return <article className="ra-card"><header className="ra-card-head"><div><h3>My open work</h3><p>Your assignments that are not yet completed</p></div></header>
    {open.length?<ul className="ra-mywork">{open.slice(0,6).map((row,index)=><li key={String(row.id||index)}><strong>{String(row.title||'Untitled')}</strong><small>{String(row.status||'')} · {attentionTiming(row.due_date)}</small></li>)}</ul>
      :<div className="ra-empty" role="note"><span>Not enough data yet</span><small>Your open assignments will appear here.</small></div>}
  </article>
}
