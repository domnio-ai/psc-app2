import type {InstitutionalIntelligence} from '../../../api'
import {Insight} from '../components/ExecutiveVisuals'
import EarlyWarningAnalytics from '../components/EarlyWarningAnalytics'
import TargetManagement from '../components/TargetManagement'
import TrendIntelligence from '../components/TrendIntelligence'
import DataQualityReadiness from '../components/DataQualityReadiness'

type Open=(title:string,rows:Record<string,unknown>[])=>void

const RATES:{key:string;label:string;basis:string}[]=[
  {key:'completionRate',label:'Completion rate',basis:'assignments completed'},
  {key:'onTimeCompletionRate',label:'On-time completion',basis:'completed on or before the due date'},
  {key:'researchCompletionRate',label:'Research completion',basis:'research projects approved'},
  {key:'approvalRate',label:'Research approval',basis:'submitted versions approved'},
]

/** The detailed management panels, kept one link away from the Overview: rates, trends, early
 *  warnings, targets and data quality. */
export default function DeeperAnalysis({token,data,onOpen,onBack}:{token:string;data:InstitutionalIntelligence;onOpen:Open;onBack:()=>void}){
  const basis=data.overview.indicatorBasis
  return <div className="ra-deeper-page">
    <button type="button" className="ra-link-button ra-back" onClick={onBack}>← Back to overview</button>
    <h3 className="ra-section-title">Deeper analysis</h3>
    <section className="ra-rates" aria-label="Rates">
      {RATES.map(rate=>{const item=basis[rate.key],denominator=Number(item?.denominator||0),numerator=Number(item?.numerator||0)
        return <article key={rate.key}><span>{rate.label}</span><strong>{denominator?`${Math.round(numerator*100/denominator)}%`:'—'}</strong><small>{denominator?`${numerator} of ${denominator} ${rate.basis}`:'Not enough data yet'}</small></article>})}
    </section>
    <Insight>{data.overview.interpretation}</Insight>
    <div className="reports-advanced-analysis-body">
      {data.capabilities.management&&<TrendIntelligence data={data} onOpen={onOpen}/>}
      <EarlyWarningAnalytics data={data} onOpen={onOpen}/>
      {data.capabilities.management&&<TargetManagement token={token} data={data} onOpen={onOpen}/>}
      <DataQualityReadiness data={data}/>
    </div>
  </div>
}
