import {Bar,BarChart,CartesianGrid,Cell,LabelList,ResponsiveContainer,Tooltip,XAxis,YAxis} from 'recharts'
import ChartCard from './ChartCard'
import ChartTooltip from './ChartTooltip'

export type DeadlineBucket={key:string;label:string;value:number}

const FILLS:Record<string,string>={Overdue:'var(--ra-critical)','Due in 7 days':'var(--ra-warning)','Due in 8–30 days':'var(--ra-stage-2)','Beyond 30 days':'var(--ra-stage-1)'}

/** Open assignments by how soon they are due. Overdue and this week carry status colours and their names. */
export default function DeadlinesChart({buckets,noDueDate,onSelect}:{buckets:DeadlineBucket[];noDueDate:number;onSelect:(bucket:DeadlineBucket)=>void}){
  const data=buckets.map(bucket=>({...bucket,fill:FILLS[bucket.key]||'var(--ra-stage-2)'}))
  const empty=data.every(bucket=>bucket.value===0)
  return <ChartCard title="Deadlines coming up" subtitle="Open assignments and tasks by due date" empty={empty}
    table={{columns:['When due','Assignments'],rows:[...data.map(bucket=>[bucket.label,bucket.value] as (string|number)[]),...(noDueDate?[['No due date',noDueDate]]:[])]}}
    footer={noDueDate?<>{noDueDate} open assignment{noDueDate===1?' has':'s have'} no due date</>:undefined}>
    <ResponsiveContainer width="100%" height={200}>
      <BarChart data={data} layout="vertical" margin={{top:4,right:36,bottom:0,left:8}} barCategoryGap="24%">
        <CartesianGrid horizontal={false} stroke="var(--ra-grid)"/>
        <XAxis type="number" allowDecimals={false} tickLine={false} axisLine={false} tick={{fill:'var(--ra-axis)',fontSize:12}}/>
        <YAxis type="category" dataKey="label" width={104} tickLine={false} axisLine={false} tick={{fill:'var(--ra-text)',fontSize:12}}/>
        <Tooltip cursor={{fill:'var(--ra-hover)'}} content={props=><ChartTooltip {...props}/>}/>
        <Bar dataKey="value" name="Assignments" radius={[0,4,4,0]} maxBarSize={22} onClick={(_,index)=>onSelect(buckets[index])} className="ra-clickable">
          {data.map(bucket=><Cell key={bucket.key} fill={bucket.fill}/>)}
          <LabelList dataKey="value" position="right" fill="var(--ra-text)" fontSize={12}/>
        </Bar>
      </BarChart>
    </ResponsiveContainer>
  </ChartCard>
}
