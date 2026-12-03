import { useEffect, useState } from 'react'
import { AreaChart, Area, BarChart, Bar, Line, ComposedChart, XAxis, YAxis, Tooltip, ResponsiveContainer, CartesianGrid } from 'recharts'
import { C, F, card, inp, LBL, TT, useIsMobile } from '../lib/theme'
import { estimateRFM, BODY_MEASUREMENTS, normalizeMeasurements } from '../lib/bodyFat'
import { hasSleep, hasSteps } from '../lib/modelInputs'
import { shiftDay as addDaysStr, fmtDate } from '../lib/calendar'
import ConsistencyHeatmap from '../ConsistencyHeatmap'
import ProgressPhotos from './ProgressPhotos'

export default function ProgressTab({ logs, rawLogs, setup, currentBF, goalWeight, currentPlan, cutIntel, workoutHistory, resolveTargets, asOfDate, onSaveLog, onOpenDate }) {
  const mobile = useIsMobile()
  const sundayDate = addDaysStr(asOfDate, -new Date(asOfDate + 'T12:00:00Z').getUTCDay())
  const sundayLog = rawLogs.find(l => l.date === sundayDate)
  const [measurementForm, setMeasurementForm] = useState(() => normalizeMeasurements(sundayLog?.measurements || {}))
  useEffect(() => setMeasurementForm(normalizeMeasurements(sundayLog?.measurements || {})), [sundayLog?.date, sundayLog?.measurements])
  const latestWeight=logs.filter(l=>l.weight!=null).at(-1)?.weight??setup.startWeight
  // modeled BF from the Cut IQ engine (same number the Cut IQ tab shows)
  const latestBF=currentBF??setup.startBF
  const weightLost=setup.startWeight-latestWeight
  const r7=logs.filter(l=>l.date>=addDaysStr(asOfDate,-6) && l.date<=asOfDate)
  const sleeps=r7.filter(hasSleep).map(l=>+l.sleep)
  const steps=r7.filter(hasSteps).map(l=>+l.steps)
  const avgSleep=sleeps.length?Math.round(sleeps.reduce((s,x)=>s+x,0)/sleeps.length*10)/10:null
  const avgSteps=steps.length?Math.round(steps.reduce((s,x)=>s+x,0)/steps.length):null
  const weightData=logs.filter(l=>l.weight!=null).map(l=>({date:fmtDate(l.date),weight:l.weight,goal:+goalWeight.toFixed(1)}))
  const sleepData=logs.filter(l=>l.sleep!=null).map(l=>({date:fmtDate(l.date),sleep:l.sleep}))
  const stepsData=logs.filter(l=>l.steps!=null).map(l=>({date:fmtDate(l.date),steps:l.steps}))
  const measuredBF = estimateRFM({ heightCm: setup.height, waistIn: measurementForm.waistIn, sex: setup.sex })
  const updateMeasurement = (key, value) => {
    const nextMeasurements = { ...measurementForm, [key]: value === '' ? null : +value }
    setMeasurementForm(nextMeasurements)
    const base = sundayLog || { date:sundayDate, weight:null, sleep:null, sleepQuality:null, steps:null, meals:[], notes:'', foodComplete:false, activityComplete:false }
    onSaveLog?.({ ...base, date:sundayDate, measurements:nextMeasurements })
  }
  return (
    <div style={{padding:mobile?12:20,maxWidth:980,margin:'0 auto',display:'grid',gap:mobile?10:16}}>
      <ConsistencyHeatmap resolveTargets={resolveTargets} logs={logs} setup={setup} cutIntel={cutIntel} workoutHistory={workoutHistory} currentPlan={currentPlan} asOfDate={asOfDate} onOpenDate={onOpenDate}/>
      <div style={{display:'grid',gridTemplateColumns:mobile?'repeat(2,1fr)':'repeat(4,1fr)',gap:12}}>
        {[{label:'Weight Lost',val:weightLost>=0?`-${weightLost.toFixed(1)}`:`+${Math.abs(weightLost).toFixed(1)}`,unit:'kg',color:weightLost>=0?C.accent:C.red},{label:'Current BF %',val:latestBF??'\u2014',unit:latestBF==null?'':'%',color:C.orange},{label:'7d Avg Sleep',val:avgSleep??'—',unit:avgSleep!=null?'hrs':'',color:C.blue},{label:'7d Avg Steps',val:avgSteps!=null?avgSteps.toLocaleString():'—',unit:'',color:C.purple}].map(({label,val,unit,color})=>(
          <div key={label} style={card({textAlign:'center'})}><div style={{fontFamily:F.mono,fontSize:28,fontWeight:700,color,lineHeight:1}}>{val}<span style={{fontSize:13}}> {unit}</span></div><div style={{fontSize:11,color:C.textSub,marginTop:6,textTransform:'uppercase',letterSpacing:'0.07em'}}>{label}</div></div>
        ))}
      </div>
      <div style={card()}>
        <div style={{fontFamily:F.head,fontWeight:700,fontSize:15,marginBottom:16}}>Weight Trend</div>
        {weightData.length>0?(
          <ResponsiveContainer width="100%" height={240}>
            {/* ComposedChart: AreaChart silently drops <Line> children, so the goal line never rendered */}
            <ComposedChart data={weightData} margin={{top:5,right:10,bottom:5,left:-20}}>
              <defs><linearGradient id="wg" x1="0" y1="0" x2="0" y2="1"><stop offset="10%" stopColor={C.accent} stopOpacity={0.2}/><stop offset="95%" stopColor={C.accent} stopOpacity={0}/></linearGradient></defs>
              <CartesianGrid strokeDasharray="3 3" stroke={C.border} vertical={false}/>
              <XAxis dataKey="date" tick={{fill:C.textSub,fontSize:11}} tickLine={false} axisLine={false}/>
              <YAxis domain={['auto','auto']} tick={{fill:C.textSub,fontSize:11}} tickLine={false} axisLine={false}/>
              <Tooltip {...TT}/>
              <Area type="monotone" dataKey="weight" stroke={C.accent} fill="url(#wg)" strokeWidth={2.5} dot={{fill:C.accent,r:3,strokeWidth:0}} name="Weight (kg)"/>
              <Line type="monotone" dataKey="goal" stroke={C.red} strokeDasharray="5 5" strokeWidth={1.5} dot={false} name="Goal"/>
            </ComposedChart>
          </ResponsiveContainer>
        ):<div style={{padding:'70px 0',textAlign:'center',color:C.textSub}}>Log your weight each day in the Today tab</div>}
      </div>
      <div style={{display:'grid',gridTemplateColumns:'1fr 1fr',gap:mobile?10:16}}>
        <div style={card()}>
          <div style={{fontSize:12,color:C.textSub,fontWeight:600,marginBottom:10}}>Sleep</div>
          {sleepData.length>1?(
            <ResponsiveContainer width="100%" height={92}>
              <AreaChart data={sleepData} margin={{top:4,right:2,bottom:0,left:2}}>
                <defs><linearGradient id="sg" x1="0" y1="0" x2="0" y2="1"><stop offset="0%" stopColor={C.blue} stopOpacity={0.3}/><stop offset="100%" stopColor={C.blue} stopOpacity={0}/></linearGradient></defs>
                <XAxis dataKey="date" hide/><YAxis domain={[4,10]} hide/>
                <Tooltip {...TT}/>
                <Area type="monotone" dataKey="sleep" stroke={C.blue} fill="url(#sg)" strokeWidth={2} dot={false} name="Sleep (hrs)"/>
              </AreaChart>
            </ResponsiveContainer>
          ):<div style={{padding:'30px 0',textAlign:'center',color:C.textSub,fontSize:12}}>Log sleep</div>}
        </div>
        <div style={card()}>
          <div style={{fontSize:12,color:C.textSub,fontWeight:600,marginBottom:10}}>Steps</div>
          {stepsData.length>1?(
            <ResponsiveContainer width="100%" height={92}>
              <BarChart data={stepsData} margin={{top:4,right:2,bottom:0,left:2}}>
                <XAxis dataKey="date" hide/><YAxis hide/>
                <Tooltip {...TT}/>
                <Bar dataKey="steps" fill={C.teal} opacity={0.85} radius={[2,2,0,0]} name="Steps"/>
              </BarChart>
            </ResponsiveContainer>
          ):<div style={{padding:'30px 0',textAlign:'center',color:C.textSub,fontSize:12}}>Log steps</div>}
        </div>
      </div>
      <div style={card({ borderLeft:`3px solid ${C.orange}` })}>
        <div style={{display:'flex',justifyContent:'space-between',alignItems:'flex-start',gap:12,marginBottom:8}}>
          <div><div style={{fontFamily:F.head,fontWeight:700,fontSize:15}}>Sunday body measurements</div><div style={{fontSize:11.5,color:C.textSub,marginTop:5,lineHeight:1.45}}>Measure relaxed, at the same time every Sunday. Units: inches.</div></div>
          <span style={{fontFamily:F.mono,fontSize:11,color:C.textFaint,whiteSpace:'nowrap'}}>{fmtDate(sundayDate)}</span>
        </div>
        <div style={{display:'grid',gridTemplateColumns:mobile?'1fr 1fr':'repeat(3,1fr)',gap:10,marginTop:12}}>
          {BODY_MEASUREMENTS.filter(m => !m.femaleOnly || setup.sex === 'female').map(m => <label key={m.key} style={{fontSize:11,color:C.textSub}}>{m.label}<span style={{display:'block',fontSize:9.5,color:C.textFaint,margin:'2px 0 5px'}}>{m.hint}</span><input type="number" inputMode="decimal" step="0.1" min="1" value={measurementForm[m.key] ?? ''} onChange={e=>updateMeasurement(m.key,e.target.value)} placeholder="—" style={inp({padding:'8px 9px',fontFamily:F.mono})} /></label>)}
        </div>
        <div style={{marginTop:14,paddingTop:13,borderTop:`1px solid ${C.border}`,display:'flex',justifyContent:'space-between',alignItems:'center',gap:12,flexWrap:'wrap'}}>
          <div><div style={LBL}>Estimated body fat · RFM</div><div style={{fontSize:11,color:C.textFaint}}>Uses height, waist and sex; not a diagnosis.</div></div>
          <div style={{fontFamily:F.mono,fontSize:24,fontWeight:700,color:measuredBF==null?C.textFaint:C.orange}}>{measuredBF == null ? '—' : `${measuredBF}%`}</div>
        </div>
        <div style={{fontSize:10.5,color:C.textFaint,marginTop:10,lineHeight:1.45}}>Arms, forearms, chest and neck are saved for weekly trend tracking. RFM does not claim they improve accuracy without a validated population-specific model.</div>
      </div>
      <ProgressPhotos asOfDate={asOfDate} />
    </div>
  )
}
