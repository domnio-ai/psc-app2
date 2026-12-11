import {Bar,BarChart,CartesianGrid,Legend,ResponsiveContainer,Tooltip,XAxis,YAxis} from 'recharts'
import ChartCard from './ChartCard'
import ChartTooltip from './ChartTooltip'

export type WorkloadPerson={id:string;name:string;completed:number;onTime:number;overdue:number;source:Record<string,unknown>}

const MAX_PEOPLE=8

/** Work per officer, stacked: completed, active on time, overdue. Workload context, not a ranking. */
export default function WorkloadChart({people,onSelect}:{people:WorkloadPerson[];onSelect:(person:WorkloadPerson)=>void}){
  const sorted=[...people].filter(person=>person.completed+person.onTime+person.overdue>0).sort((a,b)=>(b.onTime+b.overdue)-(a.onTime+a.overdue)||a.name.localeCompare(b.name))
  const shown=sorted.slice(0,MAX_PEOPLE)
  const data=shown.map(person=>({label:person.name,Completed:person.completed,'Active, on time':person.onTime,Overdue:person.overdue}))
  const height=Math.max(160,shown.length*34+48)
  const select=(index:number)=>{const person=shown[index];if(person)onSelect(person)}
  return <ChartCard title="Team workload" subtitle="Assignments and tasks per officer" empty={!shown.length}
    table={{columns:['Officer','Completed','Active, on time','Overdue'],rows:sorted.map(person=>[person.name,person.completed,person.onTime,person.overdue])}}
    footer={sorted.length>MAX_PEOPLE?<>Showing the {MAX_PEOPLE} busiest of {sorted.length} officers. “Show as table” lists everyone.</>:<>Workload context, not a staff ranking.</>}>
    <ResponsiveContainer width="100%" height={height}>
      <BarChart data={data} layout="vertical" margin={{top:4,right:12,bottom:0,left:8}} barCategoryGap="26%">
        <CartesianGrid horizontal={false} stroke="var(--ra-grid)"/>
        <XAxis type="number" allowDecimals={false} tickLine={false} axisLine={false} tick={{fill:'var(--ra-axis)',fontSize:12}}/>
        <YAxis type="category" dataKey="label" width={120} tickLine={false} axisLine={false} tick={{fill:'var(--ra-text)',fontSize:12}}/>
        <Tooltip cursor={{fill:'var(--ra-hover)'}} content={props=><ChartTooltip {...props}/>}/>
        <Legend verticalAlign="top" align="right" height={28} iconType="circle" iconSize={9} wrapperStyle={{fontSize:12,color:'var(--ra-axis)'}}/>
        <Bar dataKey="Completed" stackId="work" fill="var(--ra-stage-3)" stroke="var(--ra-surface)" strokeWidth={1} maxBarSize={20} onClick={(_,index)=>select(index)} className="ra-clickable"/>
        <Bar dataKey="Active, on time" stackId="work" fill="var(--ra-stage-1)" stroke="var(--ra-surface)" strokeWidth={1} maxBarSize={20} onClick={(_,index)=>select(index)} className="ra-clickable"/>
        <Bar dataKey="Overdue" stackId="work" fill="var(--ra-critical)" stroke="var(--ra-surface)" strokeWidth={1} radius={[0,4,4,0]} maxBarSize={20} onClick={(_,index)=>select(index)} className="ra-clickable"/>
      </BarChart>
    </ResponsiveContainer>
  </ChartCard>
}
