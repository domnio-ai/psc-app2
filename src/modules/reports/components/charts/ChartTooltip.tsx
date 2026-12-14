type TooltipEntry={name?:string|number;value?:unknown;color?:string;payload?:Record<string,unknown>}

/** Recharts tooltip body: label on top, one line per series with its swatch. Text stays in text colours. */
export default function ChartTooltip({active,payload,label,unit}:{active?:boolean;payload?:readonly TooltipEntry[];label?:string|number;unit?:string}){
  if(!active||!payload?.length)return null
  const heading=label??payload[0]?.payload?.label
  return <div className="ra-tooltip">
    {heading!==undefined&&heading!==''&&<strong>{String(heading)}</strong>}
    <ul>{payload.map((entry,index)=><li key={index}><i style={{background:String(entry.payload?.fill||entry.color||'currentColor')}} aria-hidden="true"/><span>{String(entry.name)}</span><b>{Number(entry.value||0)}{unit?` ${unit}`:''}</b></li>)}</ul>
  </div>
}
