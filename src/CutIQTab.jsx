import { useState, useMemo } from 'react'
import { Line, XAxis, YAxis, Tooltip, ResponsiveContainer, CartesianGrid, ReferenceLine, ComposedChart } from 'recharts'
import { C, F, GLOW, card, btn, inp, LBL, TT, useIsMobile, buzz } from './lib/theme'
import { Icon } from './lib/icons'
import {
  suggestRefeed,
  proteinTargetForWeight,
} from './lib/cutEngine'
import { hasSteps, weeklyTrendWeight } from './lib/planEngine'
import { bodyFatGoalWeight } from './lib/modelInputs'

import { daySpan, fmtDate, shiftDay as addDays } from './lib/calendar'

const fmtD = date => date ? fmtDate(date) : '-'
const formatWeight = weight => `${weight.toFixed(1)} kg`
const STATUS_COLOR = {
  on_track: C.teal, too_fast: C.orange, too_slow: C.gold, learning: C.textSub,
  gaining: C.red, reached: C.teal, calorie_hold: C.orange,
}
const STRENGTH_OPTS = [
  { id:'up',          label:'Up',           desc:'Lifts climbing' },
  { id:'same',        label:'Holding',       desc:'Same as last week' },
  { id:'slight_down', label:'Slight dip',    desc:'A little weaker' },
  { id:'down',        label:'Down',          desc:'Clearly weaker' },
]

export default function CutIQTab({ setup, allLogs, adaptiveTDEE, asOfDate, cutData, onSaveCutData }) {
  // cutData = { anchor, strengthSignal, strengthWeek } — owned by
  // App (single source of truth: the anchor also drives the goal and Progress)
  const mobile = useIsMobile()
  const [editAnchor, setEditAnchor] = useState(false)
  const [anchorForm, setAnchorForm] = useState({ weight:'', bf:'', goalBF:'' })
  const [savingAnchor, setSavingAnchor] = useState(false)
  const [anchorSaved, setAnchorSaved] = useState(false)
  const [anchorError, setAnchorError] = useState('')
  const [recalculateGoal, setRecalculateGoal] = useState(false)

  const save = next => onSaveCutData?.(next)

  // ── derived model outputs ──────────────────────────────────
  const chartData = useMemo(() => {
    const weighIns = allLogs.filter(log => log.weight != null)
    return weighIns.map(log => ({ date: fmtD(log.date), raw: log.weight, trend: weeklyTrendWeight(weighIns, log.date) }))
  }, [allLogs])
  const weeksIntoCut = setup?.startDate ? Math.max(0, daySpan(setup.startDate, asOfDate)) / 7 : 0
  const bodyComp=adaptiveTDEE.bodyComp
  const currentBF=adaptiveTDEE.currentBF
  const curWeight=adaptiveTDEE.currentWeight
  const currentSteps=adaptiveTDEE.stepGoal
  const projection=adaptiveTDEE.projection
  const pace=adaptiveTDEE.review
  const daysLeft=adaptiveTDEE.daysLeft
  const inMaintenance=adaptiveTDEE.phase==='maintenance'
  // Advisory adherence uses finished calendar days. A partly logged today
  // must not manufacture a plateau or suppress a fully logged prior window.
  const priorLogs=useMemo(()=>allLogs.filter(log=>log.date<asOfDate),[allLogs,asOfDate])
  const movementAdherence=useMemo(()=>{
    const end=addDays(asOfDate,-1),start=addDays(end,-13)
    const byDate=new Map(priorLogs.map(log=>[log.date,log]))
    const days=Array.from({length:14},(_,i)=>byDate.get(addDays(start,i)))
    return days.every(log=>hasSteps(log)&&log.steps>=currentSteps*.95)?1:0
  },[priorLogs,currentSteps,asOfDate])

  // refeed / diet-break advisor (cut phase only — pointless in maintenance)
  const refeed = useMemo(() => adaptiveTDEE.phase === 'cut' && adaptiveTDEE.isDataDriven ? suggestRefeed({
    logs: priorLogs, weeksIntoCut, maintenance: adaptiveTDEE?.base || 0, currentWeight: curWeight,
    targetCalories: adaptiveTDEE?.target,
    movementAdherence, asOfDate, proteinFactor: cutData?.proteinFactor,
  }) : null, [priorLogs, weeksIntoCut, adaptiveTDEE.isDataDriven, adaptiveTDEE?.base, adaptiveTDEE?.target, adaptiveTDEE.phase, curWeight, movementAdherence, asOfDate, cutData?.proteinFactor])

  // weekly strength check-in due?
  const thisWeek = Math.max(0,Math.floor(weeksIntoCut))
  const checkInDue = !adaptiveTDEE.strengthSignal

  if (!setup) return <div style={{ textAlign:'center', padding:'60px 0', color:C.textSub }}>Complete setup first</div>

  const bodyFatGoal = setup.goalSource === 'starting_body_fat'
  const goalLabel = bodyFatGoal ? `${+adaptiveTDEE.goalWeight} kg (${setup.goalBF}% body fat)` : `${+setup.goalWeight} kg`
  const hasGoalBF = setup.goalBF != null && setup.goalBF >= 3 && setup.goalBF <= 60
  const goalBFForAnchor = hasGoalBF ? setup.goalBF : anchorForm.goalBF === '' ? null : +anchorForm.goalBF
  const newGoalWeight = recalculateGoal ? bodyFatGoalWeight(anchorForm.weight, anchorForm.bf, goalBFForAnchor) : null
  const remainingKg = Math.max(0, curWeight - adaptiveTDEE.goalWeight)
  const newRemainingKg = newGoalWeight == null ? null : Math.max(0, curWeight - newGoalWeight)
  const saveAnchor = async event => {
    event.preventDefault()
    if (savingAnchor) return
    setAnchorError('')
    if (asOfDate < setup.startDate) {
      setAnchorError('Re-anchor on or after your cut start date.')
      return
    }
    if (newGoalWeight != null && (newGoalWeight < 35 || newGoalWeight > 350)) {
      setAnchorError('This anchor puts the calculated goal outside 35–350 kg. Review the weight, body fat and goal in Settings.')
      return
    }
    setSavingAnchor(true)
    try {
      const goal = recalculateGoal
        ? { source:'body_fat', bf:goalBFForAnchor, contextKey:adaptiveTDEE.goalContextKey }
        : { source:'scale', weight:adaptiveTDEE.goalWeight, contextKey:adaptiveTDEE.goalContextKey }
      const anchor = { date:asOfDate, weight:+anchorForm.weight, bf:+anchorForm.bf, goal }
      const saved = await save(current => ({
        ...current, anchor,
        anchorHistory: [...new Map([...(Array.isArray(current.anchorHistory) ? current.anchorHistory : []), current.anchor, anchor]
          .filter(value => value?.date).map(value => [value.date, value])).values()],
      }))
      if (saved) { setEditAnchor(false); setAnchorSaved(true) }
    } finally { setSavingAnchor(false) }
  }

  return (
    <div style={{ padding:mobile?12:20, maxWidth:980, margin:'0 auto', display:'grid', gap:mobile?10:16 }}>
      {/* ─── HERO: Projection ─── */}
      <div style={card({ background:`linear-gradient(165deg, #16111f 0%, #0d0b13 100%)`, border:`1px solid ${C.accent}33` })}>
        <div style={{ display:'flex', alignItems:'center', gap:9, marginBottom:16 }}>
          <Icon name="target" size={17} color={C.accent} style={{marginTop:1}} />
          <div style={{ fontFamily:F.head, fontWeight:800, fontSize:17 }}>Cut Intelligence</div>
        </div>

        {projection?.reached ? (
          <div style={{ textAlign:'center', padding:'20px 0' }}>
            <div style={{ display:'flex', justifyContent:'center', marginBottom:8 }}><Icon name="trophy" size={40} color={C.gold} /></div>
            <div style={{ fontFamily:F.head, fontWeight:800, fontSize:22, color:C.teal }}>Goal reached!</div>
          </div>
        ) : projection?.early ? (
          <div style={{ display:'grid', gridTemplateColumns:mobile?'1fr':'1.2fr 1fr', gap:18, alignItems:'center' }}>
            <div>
              <div style={LBL}>Weight trend</div>
              <div style={{ fontFamily:F.head, fontWeight:800, fontSize:mobile?22:24, color:C.accent, lineHeight:1.15 }}>
                Building your projection
              </div>
              <div style={{ fontSize:12.5, color:C.textSub, marginTop:8, lineHeight:1.5 }}>
                {projection.reason}
              </div>
            </div>
            <div style={{ display:'grid', gap:8 }}>
              {[
                { label:'Current trend',  val:formatWeight(curWeight), color:C.text },
                { label:'Est. body fat',   val:currentBF==null?'—':`${(+currentBF).toFixed(1)}%`, color:C.orange },
                { label:'Goal',            val:goalLabel, color:C.teal },
              ].map(s=>(
                <div key={s.label} style={{ display:'flex', justifyContent:'space-between', alignItems:'center', background:'rgba(255,255,255,0.02)', borderRadius:11, padding:'9px 13px' }}>
                  <span style={{ fontSize:12, color:C.textSub }}>{s.label}</span>
                  <span style={{ fontFamily:F.mono, fontSize:15, color:s.color, fontWeight:700 }}>{s.val}</span>
                </div>
              ))}
            </div>
          </div>
        ) : projection?.stalled ? (
          <div style={{ textAlign:'center', padding:'14px 0' }}>
            <div style={{ fontFamily:F.head, fontWeight:800, fontSize:20, color:C.gold }}>No goal date at your overall pace</div>
            <div style={{ fontSize:13, color:C.textSub, marginTop:6 }}>A goal date needs a clearer downward trend across your cut.</div>
          </div>
        ) : projection ? (
          <div>
            <div style={LBL}>Projected to hit {goalLabel}</div>
            <div style={{ fontFamily:F.head, fontWeight:800, fontSize:mobile?28:30, color:C.accent, lineHeight:1.1, marginBottom:4 }}>
              {fmtD(projection.dateMid)} <span style={{ fontSize:15, color:C.textSub, fontWeight:600 }}>· in {projection.weeksMid} weeks</span>
            </div>
            <div style={{ fontSize:12.5, color:C.textSub, marginBottom:4 }}>
              Overall loss of {projection.weeklyLossKg} kg/week across this cut
            </div>
            <div style={{ fontSize:11.5, color:C.textFaint, marginBottom:16 }}>
              25% faster to 25% slower · {fmtD(projection.dateFast)} – {fmtD(projection.dateSlow)}
            </div>
            <div style={{ display:'grid', gridTemplateColumns:'repeat(3,1fr)', gap:9 }}>
              {[
                { label:'Current BF', val:currentBF==null?'—':`${(+currentBF).toFixed(1)}%`, color:C.orange },
                { label:'Current trend', val:formatWeight(curWeight), color:C.teal },
                { label:'kg to goal', val:`${projection.kgToGo}`,                color:C.accent },
              ].map(s=>(
                <div key={s.label} style={{ textAlign:'center', background:'rgba(255,255,255,0.03)', borderRadius:12, padding:'11px 6px' }}>
                  <div style={{ fontFamily:F.mono, fontSize:17, fontWeight:700, color:s.color }}>{s.val}</div>
                  <div style={{ fontSize:9.5, color:C.textSub, marginTop:4 }}>{s.label}</div>
                </div>
              ))}
            </div>
          </div>
        ) : (
          <div style={{ textAlign:'center', padding:'14px 0', color:C.textSub, fontSize:13 }}>
            Log weight daily for ~2 weeks to unlock your projection.
          </div>
        )}
      </div>

      {/* ─── COACH: maintenance mode after the cut window ─── */}
      {inMaintenance && (
        <div style={card({ borderLeft:`3px solid ${C.teal}` })}>
          <div style={{ display:'flex', alignItems:'center', gap:9, marginBottom:10 }}>
            <Icon name="flag" size={16} color={C.teal} style={{marginTop:1}} />
            <div style={{ fontFamily:F.head, fontWeight:700, fontSize:15, color:C.teal }}>{adaptiveTDEE.phaseReason==='goal'?'Goal confirmed':'Saved maintenance phase'} — maintenance mode</div>
          </div>
          <div style={{ display:'grid', gap:7 }}>
            {[
              `Your target now matches estimated maintenance (~${adaptiveTDEE.base} kcal at baseline activity). Completed extra movement still earns food; keep logging to refine the estimate.`,
              'The goal now is a FLAT trend line — weight holding steady while eating more.',
              `Keep protein at ${proteinTargetForWeight(curWeight)}g and keep lifting heavy; that's what locks the result in.`,
              'To begin another cut, choose a new start date and goal in Settings.',
            ].map((a,i)=>(
              <div key={i} style={{ display:'flex', gap:9, alignItems:'flex-start', fontSize:12.5, color:C.text, opacity:0.85, lineHeight:1.5 }}>
                <span style={{ color:C.teal, flexShrink:0 }}>›</span>{a}
              </div>
            ))}
          </div>
        </div>
      )}

      {/* ─── COACH: Pace controller ─── */}
      {!inMaintenance && pace && (
        <div style={card({ borderLeft:`3px solid ${STATUS_COLOR[pace.status]||C.accent}` })}>
          <div style={{ display:'flex', alignItems:'center', gap:9, marginBottom:6 }}>
            <Icon name="compass" size={16} color={STATUS_COLOR[pace.status]||C.accent} style={{marginTop:1}} />
            <div style={{ fontFamily:F.head, fontWeight:700, fontSize:15, color:STATUS_COLOR[pace.status]||C.accent }}>{pace.headline}</div>
          </div>

          {adaptiveTDEE.deadlineMissed && <p style={{fontSize:14,color:C.orange,lineHeight:1.5}}>The deadline passed, but the goal is not confirmed. The cut continues within its limits; review the timeline.</p>}
          {pace.goalTooAggressive && !adaptiveTDEE.deadlineMissed && (
            <div style={{ background:'rgba(240,86,111,0.1)', border:`1px solid ${C.red}33`, borderRadius:11, padding:'11px 14px', fontSize:12.5, color:C.text, lineHeight:1.55, margin:'10px 0' }}>
              Hitting {goalLabel} in {daysLeft} days needs {pace.requiredPct}%/wk, beyond the automatic planning limit.
              {adaptiveTDEE.isManual ? ' A fixed calorie target is active.' : adaptiveTDEE.atDeficitLimit ? ' The baseline plan already uses its maximum permitted deficit.' : ' Food reviews use your logged results to decide changes.'}
              {' '}Review the timeline.
            </div>
          )}

          <div style={{ display:'grid', gap:7, marginTop:10 }}>
            {pace.actions.map((a,i)=>(
              <div key={i} style={{ display:'flex', gap:9, alignItems:'flex-start', fontSize:12.5, color:C.text, opacity:0.85, lineHeight:1.5 }}>
                <span style={{ color:STATUS_COLOR[pace.status]||C.accent, flexShrink:0 }}>›</span>{a}
              </div>
            ))}
          </div>

          {adaptiveTDEE.foodReview && <details style={{ marginTop: 14, color: C.textSub, fontSize: 13 }}>
            <summary style={{ cursor: 'pointer' }}>Last food review ({fmtD(adaptiveTDEE.foodReview.date)})</summary>
            <p>{adaptiveTDEE.foodReview.reason}</p>
          </details>}

          {/* rate readout — only once we have a real measured rate */}
          {!pace.learning && (
            <div style={{marginTop:14,paddingTop:14,borderTop:`1px solid ${C.borderSoft}`}}>
              <div style={{display:'grid',gridTemplateColumns:'repeat(3,minmax(0,1fr))',gap:12,fontSize:14,color:C.textSub}}>
                {[
                  ['Recent pace', pace.actualRateKg],
                  ['Current plan', pace.idealRateKg],
                  ['Deadline needs', pace.requiredRateKg],
                ].map(([label,rate])=><div key={label}><div>{label}</div><strong style={{color:C.text,fontFamily:F.mono,fontSize:13}}>{rate==null?'—':`${rate} kg/wk`}</strong></div>)}
              </div>
            </div>
          )}
          {projection?.dateMid && !adaptiveTDEE.deadlineMissed && (
            <div style={{fontSize:13,color:pace.deadlineStatus==='behind'?C.orange:C.textSub,marginTop:10}}>
              {pace.deadlineStatus==='behind'
                ? 'At your overall pace, the goal date falls after the deadline.'
                : 'At your overall pace, the goal date is within the deadline.'}
            </div>
          )}
        </div>
      )}

      {/* ─── Refeed / diet-break advisor ─── */}
      {refeed && (
        <div style={card({ border:`1px solid ${C.gold}55`, background:`linear-gradient(165deg, #1a160d 0%, #100e0a 100%)` })}>
          <div style={{ display:'flex', alignItems:'center', gap:9, marginBottom:8 }}>
            <Icon name={refeed.kind === 'break' ? 'flag' : 'beaker'} size={16} color={C.gold} style={{marginTop:1}} />
            <div style={{ fontFamily:F.head, fontWeight:700, fontSize:15, color:C.gold }}>{refeed.headline}</div>
          </div>
          <div style={{ fontSize:12.5, color:C.textSub, lineHeight:1.55, marginBottom:12 }}>{refeed.reason}</div>
          <div style={{ display:'grid', gap:7 }}>
            {refeed.protocol.map((p,i)=>(
              <div key={i} style={{ display:'flex', gap:9, alignItems:'flex-start', fontSize:12.5, color:C.text, opacity:0.85, lineHeight:1.5 }}>
                <span style={{ color:C.gold, flexShrink:0 }}>›</span>{p}
              </div>
            ))}
          </div>
        </div>
      )}

      {/* ─── Weekly strength check-in ─── */}
      <div style={card(checkInDue ? { border:`1px solid ${C.accent}55`, boxShadow:GLOW(C.accent) } : {})}>
        <div style={{ display:'flex', alignItems:'center', justifyContent:'space-between', marginBottom:4 }}>
          <div style={{ fontFamily:F.head, fontWeight:700, fontSize:15 }}>Weekly Strength Check-in</div>
          {checkInDue && <span style={{ fontSize:10, color:C.accent, background:'rgba(167,139,250,0.12)', border:`1px solid ${C.accent}44`, padding:'3px 10px', borderRadius:20, fontWeight:700 }}>DUE</span>}
        </div>
        <div style={{ fontSize:12.5, color:C.textSub, marginBottom:14, lineHeight:1.5 }}>
          How do your main lifts feel compared with last week?
        </div>
        <div style={{ display:'grid', gridTemplateColumns:mobile?'1fr 1fr':'repeat(4,1fr)', gap:8 }}>
          {STRENGTH_OPTS.map(o=>(
            <button key={o.id} onClick={()=>{ buzz(12); const report={ weekKey:thisWeek, signal:o.id, recordedAt:asOfDate }; save(current => ({ ...current, strengthSignal: o.id, strengthWeek: thisWeek, strengthReports: [...(Array.isArray(current.strengthReports) ? current.strengthReports : []).filter(r => r && Number(r.weekKey) !== thisWeek), report] })) }}
              style={{ ...btn(adaptiveTDEE.strengthSignal===o.id,true), flexDirection:'column', display:'flex', alignItems:'center', gap:3, padding:'12px 6px', textAlign:'center' }}>
              <span style={{ fontWeight:700 }}>{o.label}</span>
              <span style={{ fontSize:10, color:adaptiveTDEE.strengthSignal===o.id?'#0a0612':C.textSub }}>{o.desc}</span>
            </button>
          ))}
        </div>
      </div>

      {/* ─── Trend weight chart ─── */}
      <div style={card()}>
        <div style={{ fontFamily:F.head, fontWeight:700, fontSize:15, marginBottom:4 }}>Weight Trend</div>
        <div style={{ fontSize:12, color:C.textSub, marginBottom:14 }}>Faint = scale weight · Bold = 7-day trend</div>
        {chartData.length > 1 ? (
          <ResponsiveContainer width="100%" height={210}>
            <ComposedChart data={chartData} margin={{ top:5, right:8, bottom:5, left:-18 }}>
              <CartesianGrid strokeDasharray="3 3" stroke={C.borderSoft} vertical={false} />
              <XAxis dataKey="date" tick={{ fill:C.textSub, fontSize:10 }} tickLine={false} axisLine={false} minTickGap={28} />
              <YAxis domain={['dataMin - 0.5','dataMax + 0.5']} tick={{ fill:C.textSub, fontSize:10 }} tickLine={false} axisLine={false} />
              <Tooltip {...TT} formatter={(value, name) => name === 'Trend' ? formatWeight(value) : value} />
              <Line type="monotone" dataKey="raw" stroke={C.textFaint} strokeWidth={1} dot={false} name="Scale" />
              <Line type="monotone" dataKey="trend" stroke={C.accent} strokeWidth={2.5} dot={false} name="Trend" />
              {projection?.goalWeight && <ReferenceLine y={projection.goalWeight} stroke={C.teal} strokeDasharray="5 4" label={{ value:`Goal ${projection.goalWeight}kg`, fill:C.teal, fontSize:10, position:'insideTopRight' }} />}
            </ComposedChart>
          </ResponsiveContainer>
        ) : (
          <div style={{ textAlign:'center', padding:'30px 0', color:C.textFaint, fontSize:13 }}>Need a few daily weigh-ins to draw the trend.</div>
        )}
      </div>

      {/* ─── Body composition + re-anchor ─── */}
      <details style={card()}>
        <summary style={{fontFamily:F.head,fontWeight:700,fontSize:15,cursor:'pointer'}}>Body Composition</summary>
        <div style={{ display:'flex', justifyContent:'flex-end', alignItems:'center', margin:'14px 0' }}>
          <button style={btn(false,true)} onClick={()=>{ setAnchorForm({ weight:curWeight?.toFixed(1)||'', bf:'', goalBF:setup.goalBF == null ? '' : String(setup.goalBF) }); setRecalculateGoal(true); setAnchorSaved(false); setAnchorError(''); setEditAnchor(true) }}>Re-anchor</button>
        </div>
        {adaptiveTDEE.anchor?.bf != null && <div style={{ fontSize:12, color:C.textSub, lineHeight:1.5, marginBottom:12 }}>
          Anchor: {fmtD(adaptiveTDEE.anchor.date)} · {adaptiveTDEE.anchor.weight} kg at {adaptiveTDEE.anchor.bf}% body fat.
          {' '}Goal weight: {adaptiveTDEE.goalWeight.toFixed(1)} kg{bodyFatGoal ? ` for ${setup.goalBF}% body fat.` : '.'}
        </div>}
        {anchorSaved && <div role="status" style={{ fontSize:12, color:C.teal, marginBottom:12 }}>
          Anchor saved. Remaining loss: {remainingKg.toFixed(2)} kg.
          {recalculateGoal ? ' Goal weight and projection recalculated.' : ' Keeping your fixed weight goal.'}
          {' '}Food target: {adaptiveTDEE.target} kcal at usual steps.
          {adaptiveTDEE.isManual ? ' Your manual override stays fixed.' : adaptiveTDEE.atDeficitLimit ? ' The current deficit limit applies.' : ''}
        </div>}
        {bodyComp ? (
          <>
            <div style={{ display:'grid', gridTemplateColumns:'repeat(3,1fr)', gap:10, marginBottom:12 }}>
              {[
                { label:'Est. BF%',   val:`${bodyComp.bf}%`,         color:C.orange },
                { label:'Fat lost',   val:`${bodyComp.fatLost} kg`,  color:C.teal },
                { label:'Lean lost',  val:`${bodyComp.leanLost} kg`, color:bodyComp.leanLost>1?C.red:C.textSub },
              ].map(s=>(
                <div key={s.label} style={{ textAlign:'center', background:'rgba(255,255,255,0.02)', borderRadius:12, padding:'14px 8px', border:`1px solid ${C.borderSoft}` }}>
                  <div style={{ fontFamily:F.mono, fontSize:20, fontWeight:700, color:s.color }}>{s.val}</div>
                  <div style={{ fontSize:11, color:C.textSub, marginTop:4 }}>{s.label}</div>
                </div>
              ))}
            </div>
            <div style={{ fontSize:11.5, color:C.textFaint, lineHeight:1.5 }}>
              Of {bodyComp.massLost} kg lost since anchor, ~{Math.round(bodyComp.fatFractionUsed*100)}% modelled as fat
              {adaptiveTDEE.strengthSignal ? ` (from your "${STRENGTH_OPTS.find(o=>o.id===adaptiveTDEE.strengthSignal)?.label}" strength signal)` : ' (default — log a strength check-in to refine)'}.
              Scales lie day-to-day; re-anchor from a progress photo or your Realme reading when you trust it.
            </div>
          </>
        ) : (
          <div style={{ fontSize:13, color:C.textSub }}>Set an anchor and log weight to estimate composition.</div>
        )}

        {editAnchor && (
          <form onSubmit={saveAnchor} style={{ marginTop:14, background:'rgba(255,255,255,0.02)', borderRadius:12, padding:14, border:`1px solid ${C.border}` }}>
            <div style={{ ...LBL, marginBottom:10 }}>Re-anchor body fat (use your Realme reading or honest visual)</div>
            <div style={{ display:'grid', gridTemplateColumns:'1fr 1fr', gap:8, marginBottom:10 }}>
              <div><label htmlFor="anchor-weight" style={LBL}>Weight (kg)</label><input id="anchor-weight" style={inp()} type="number" inputMode="decimal" step="0.1" min="35" max="350" required value={anchorForm.weight} onChange={e=>setAnchorForm(p=>({...p,weight:e.target.value}))} /></div>
              <div><label htmlFor="anchor-bf" style={LBL}>Body fat %</label><input id="anchor-bf" style={inp()} type="number" inputMode="decimal" step="0.1" min="3" max="65" required value={anchorForm.bf} placeholder="e.g. 19" onChange={e=>setAnchorForm(p=>({...p,bf:e.target.value}))} /></div>
            </div>
            <label style={{ display:'flex', alignItems:'center', gap:8, fontSize:12, color:C.text, marginBottom:10 }}>
              <input type="checkbox" style={{ appearance:'auto', WebkitAppearance:'checkbox', width:16, height:16, flexShrink:0, accentColor:C.accent }} checked={recalculateGoal} onChange={event => setRecalculateGoal(event.target.checked)} />
              {hasGoalBF ? `Recalculate goal weight for ${setup.goalBF}% body fat` : 'Recalculate goal weight from body fat'}
            </label>
            {!hasGoalBF && recalculateGoal && <div style={{ marginBottom:12 }}>
              <label htmlFor="anchor-goal-bf" style={LBL}>Goal body fat %</label>
              <input id="anchor-goal-bf" style={inp()} type="number" inputMode="decimal" step="0.1" min="3" max="60" required value={anchorForm.goalBF} onChange={event => setAnchorForm(previous => ({ ...previous, goalBF:event.target.value }))} />
              <div style={{ fontSize:12, color:C.textSub, marginTop:6 }}>A target body-fat percentage is needed to calculate a new goal weight.</div>
            </div>}
            <div style={{ fontSize:12, color:C.textSub, lineHeight:1.5, marginBottom:12 }}>
              {recalculateGoal ? newGoalWeight != null
                ? `New goal: ${newGoalWeight.toFixed(1)} kg for ${goalBFForAnchor}% body fat. Saving recalculates kilograms remaining, the goal projection and adaptive food target.`
                : 'Enter your measurements and goal body fat to calculate the new weight goal.'
                : `Keeping your ${adaptiveTDEE.goalWeight.toFixed(1)} kg weight goal. Select the option above to recalculate it from body fat.`}
              {' '}Fat and lean loss restart from this anchor.
              {adaptiveTDEE.isManual && ' Your manual calorie target stays fixed until you choose the adaptive target.'}
            </div>
            {newRemainingKg != null && <div style={{ fontSize:13, color:C.teal, marginBottom:12 }}>
              Remaining loss: {remainingKg.toFixed(2)} kg → {newRemainingKg.toFixed(2)} kg
            </div>}
            {anchorError && <div role="alert" style={{ color:C.red, fontSize:12, marginBottom:10 }}>{anchorError}</div>}
            <div style={{ display:'flex', gap:8 }}>
              <button type="submit" style={btn(true,true)} disabled={savingAnchor}>{savingAnchor ? 'Saving…' : 'Save Anchor'}</button>
              <button type="button" style={btn(false,true)} disabled={savingAnchor} onClick={()=>setEditAnchor(false)}>Cancel</button>
            </div>
          </form>
        )}
      </details>

    </div>
  )
}
