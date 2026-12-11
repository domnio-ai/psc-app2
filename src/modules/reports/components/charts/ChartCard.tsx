import {useId,useState} from 'react'
import type {ReactNode} from 'react'

export type ChartTable={columns:string[];rows:(string|number)[][]}

/** A titled chart panel with a "Not enough data yet" state and a table view of the same numbers. */
export default function ChartCard({title,subtitle,empty,table,wide,children,footer}:{title:string;subtitle?:string;empty:boolean;table:ChartTable;wide?:boolean;children:ReactNode;footer?:ReactNode}){
  const [asTable,setAsTable]=useState(false)
  const headingId=useId()
  return <article className={`ra-card${wide?' ra-card-wide':''}`} aria-labelledby={headingId}>
    <header className="ra-card-head">
      <div><h3 id={headingId}>{title}</h3>{subtitle&&<p>{subtitle}</p>}</div>
      {!empty&&<button type="button" className="ra-link-button" aria-pressed={asTable} onClick={()=>setAsTable(value=>!value)}>{asTable?'Show chart':'Show as table'}</button>}
    </header>
    {empty
      ?<div className="ra-empty" role="note"><span>Not enough data yet</span><small>This chart fills in as work is recorded for the selected period.</small></div>
      :asTable
        ?<div className="ra-table-wrap"><table className="ra-table"><thead><tr>{table.columns.map(column=><th key={column} scope="col">{column}</th>)}</tr></thead><tbody>{table.rows.map((row,index)=><tr key={index}>{row.map((cell,cellIndex)=>cellIndex===0?<th key={cellIndex} scope="row">{cell}</th>:<td key={cellIndex}>{cell}</td>)}</tr>)}</tbody></table></div>
        :<div className="ra-plot">{children}</div>}
    {!empty&&footer&&<footer className="ra-card-foot">{footer}</footer>}
  </article>
}
