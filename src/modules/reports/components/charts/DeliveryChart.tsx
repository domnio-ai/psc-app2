import {Bar,BarChart,CartesianGrid,Legend,ResponsiveContainer,Tooltip,XAxis,YAxis} from 'recharts'
import ChartCard from './ChartCard'
import ChartTooltip from './ChartTooltip'

export type DeliveryRow={label:string;created:number;completed:number}

/** New vs completed assignments per month: two series, one axis. */
export default function DeliveryChart({rows}:{rows:DeliveryRow[]}){
  const data=rows.map(row=>({label:shortMonth(row.label),month:row.label,New:Number(row.created||0),Completed:Number(row.completed||0)}))
  const empty=data.every(row=>row.New===0&&row.Completed===0)
  const totals=data.reduce((sum,row)=>({created:sum.created+row.New,completed:sum.completed+row.Completed}),{created:0,completed:0})
  return <ChartCard wide title="Delivery over time" subtitle="Assignments started and finished each month" empty={empty}
    table={{columns:['Month','New','Completed'],rows:data.map(row=>[row.month,row.New,row.Completed])}}
    footer={<>{totals.completed} completed and {totals.created} new in this period</>}>
    <ResponsiveContainer width="100%" height={240}>
      <BarChart data={data} margin={{top:8,right:8,bottom:0,left:-16}} barGap={2} barCategoryGap="28%">
        <CartesianGrid vertical={false} stroke="var(--ra-grid)"/>
        <XAxis dataKey="label" tickLine={false} axisLine={{stroke:'var(--ra-grid)'}} tick={{fill:'var(--ra-axis)',fontSize:12}}/>
        <YAxis allowDecimals={false} tickLine={false} axisLine={false} tick={{fill:'var(--ra-axis)',fontSize:12}}/>
        <Tooltip cursor={{fill:'var(--ra-hover)'}} content={props=><ChartTooltip {...props} label={data.find(row=>row.label===props.label)?.month??props.label}/>}/>
        <Legend verticalAlign="top" align="right" height={28} iconType="circle" iconSize={9} wrapperStyle={{fontSize:12,color:'var(--ra-axis)'}}/>
        <Bar dataKey="New" fill="var(--ra-series-1)" radius={[4,4,0,0]} maxBarSize={26}/>
        <Bar dataKey="Completed" fill="var(--ra-series-2)" radius={[4,4,0,0]} maxBarSize={26}/>
      </BarChart>
    </ResponsiveContainer>
  </ChartCard>
}

function shortMonth(label:string){return label.replace(/\s+\d{4}$/,'')}
