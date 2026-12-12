import {Cell,Pie,PieChart,ResponsiveContainer,Tooltip} from 'recharts'
import ChartCard from './ChartCard'
import ChartTooltip from './ChartTooltip'

export type Stage={label:string;value:number}

const STAGE_FILLS=['var(--ra-stage-1)','var(--ra-stage-2)','var(--ra-stage-3)','var(--ra-stage-4)']

/** Where assignments are now, as ordered stages on one blue ramp. Counts are labelled beside the ring. */
export default function StageDonut({stages,onSelect}:{stages:Stage[];onSelect:(stage:Stage)=>void}){
  const total=stages.reduce((sum,stage)=>sum+stage.value,0)
  const data=stages.map((stage,index)=>({...stage,fill:STAGE_FILLS[index%STAGE_FILLS.length]}))
  return <ChartCard title="Where work is now" subtitle="Assignments by stage" empty={total===0}
    table={{columns:['Stage','Assignments','Share'],rows:data.map(stage=>[stage.label,stage.value,`${percent(stage.value,total)}%`])}}>
    <div className="ra-donut">
      <div className="ra-donut-ring">
        <ResponsiveContainer width="100%" height={200}>
          <PieChart>
            <Pie data={data} dataKey="value" nameKey="label" innerRadius="62%" outerRadius="92%" paddingAngle={data.filter(stage=>stage.value>0).length>1?2:0} stroke="var(--ra-surface)" strokeWidth={2} isAnimationActive={false} onClick={(_,index)=>onSelect(stages[index])} className="ra-clickable">
              {data.map(stage=><Cell key={stage.label} fill={stage.fill}/>)}
            </Pie>
            <Tooltip content={props=><ChartTooltip {...props}/>}/>
          </PieChart>
        </ResponsiveContainer>
        <div className="ra-donut-centre" aria-hidden="true"><strong>{total}</strong><span>assignments</span></div>
      </div>
      <ul className="ra-donut-legend">
        {data.map(stage=><li key={stage.label}><button type="button" onClick={()=>onSelect(stage)}><i style={{background:stage.fill}} aria-hidden="true"/><span>{stage.label}</span><b>{stage.value}</b><small>{percent(stage.value,total)}%</small></button></li>)}
      </ul>
    </div>
  </ChartCard>
}

function percent(value:number,total:number){return total?Math.round(value*100/total):0}
