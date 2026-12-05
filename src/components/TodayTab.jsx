import { useEffect, useMemo, useRef, useState } from 'react'
import { C, F, SHADOW, card, btn, inp, LBL, RADIUS, BAR, useIsMobile, buzz } from '../lib/theme'
import { Icon } from '../lib/icons'
import LogNumberInput from '../LogNumberInput'
import TargetDetails from '../TargetDetails'
import { FoodPicker, UNIT_LABEL } from './MealEditors'
import { FOOD_DB, computeFoodMacros, mealFromFood, mealFromRecipe } from '../lib/foodDB'
import { hasSteps, withinCalorieTarget } from '../lib/modelInputs'
import { completeFood } from '../lib/planEngine'
import { localDateStr, shiftDay as addDaysStr, fmtDate, DAY_NAMES } from '../lib/calendar'
import RecordComparison from './RecordComparison'

function getCoachInsights(setup, todayLog, tdeeData, macros, stepData, isToday = true, streaks = null) {
  if (!todayLog) return []
  const todayCals    = todayLog.meals?.reduce((s, m) => s + (+m.cals || 0), 0) || 0
  const todayProtein = Math.round((todayLog.meals?.reduce((s, m) => s + (+m.protein || 0), 0) || 0) * 10) / 10
  const insights     = []
  const hour = isToday ? Number(new Intl.DateTimeFormat('en-GB', {
    timeZone: setup.timeZone, hour: 'numeric', hourCycle: 'h23',
  }).format(new Date())) : 0
  if (tdeeData.phase === 'maintenance') {
    insights.push({ color: C.good, msg: `Goal confirmed. Today's maintenance allowance is ${macros.calTarget} kcal.` })
  }
  // streak recognition
  if (streaks && streaks.logging >= 3) {
    insights.push({ color: C.orange, msg: `${streaks.logging}-day logging streak${streaks.protein >= 2 ? `, with ${streaks.protein} days at your protein target` : ''}.` })
  }
  // in-app nudges — only meaningful for the live "today" view
  if (isToday) {
    if (hour >= 12 && todayLog.weight == null) {
      insights.push({ color: C.gold, msg: `No weigh-in yet today — the trend model is only as good as its data.` })
    }
    if (hour >= 21 && (!todayLog.meals || todayLog.meals.length === 0) && macros.calTarget > 0) {
      insights.push({ color: C.gold, msg: `No meals logged today. Log them now while you still remember.` })
    }
  }
  if (macros.calTarget > 0 && todayCals > macros.calTarget * 0.4) {
    const short = Math.round((macros.proteinG - todayProtein) * 10) / 10
    if (short > 20) insights.push({ color: C.bad, msg: `Protein is ${short}g short of today's ${macros.proteinG}g target. Add a protein source to your next meal.` })
  }
  if (todayLog.sleep > 0 && todayLog.sleep < 6.5) {
    insights.push({ color: C.bad, msg: `${todayLog.sleep} hours of sleep logged.` })
  }
  if (todayProtein >= macros.proteinG && macros.proteinG > 0) {
    insights.push({ color: C.good, msg: `Protein target hit — ${todayProtein}g logged against ${macros.proteinG}g. That is the muscle-preserving habit that matters most.` })
  }
  if (completeFood(todayLog) && withinCalorieTarget(todayCals, macros.calTarget)) {
    insights.push({ color: C.good, msg: `Calories are landing inside today's target window (${todayCals}/${macros.calTarget} kcal). Close the day without chasing perfection.` })
  }
  if (hasSteps(todayLog) && stepData.goal > 0) {
    if (todayLog.steps >= stepData.goal) {
      insights.push({ color: C.good, msg: `Movement target hit — ${todayLog.steps.toLocaleString()} steps. Keep the rest of the day easy and recover.` })
    } else if (hour >= 17) {
      const remainingSteps = Math.max(0, stepData.goal - todayLog.steps)
      insights.push({ color: C.orange, msg: `${remainingSteps.toLocaleString()} steps left to reach today's movement target. A short walk now is enough; do not turn it into punishment.` })
    }
  }
  if(tdeeData.review && tdeeData.phase==='cut')insights.push({color:tdeeData.review.status==='on_track'?C.teal:C.textSub,msg:tdeeData.review.headline})
  return insights.slice(0, 6)
}

function CalorieRing({ consumed, target, size = 168 }) {
  const stroke = 13
  const r      = (size - stroke) / 2
  const circ   = 2 * Math.PI * r
  const [mounted, setMounted] = useState(false)
  useEffect(() => { const t = requestAnimationFrame(() => setMounted(true)); return () => cancelAnimationFrame(t) }, [])
  const pct    = mounted ? (target > 0 ? Math.min(consumed / target, 1) : 0) : 0
  const over   = consumed > target
  const remaining = target - consumed
  // Design spec: ring stays accent purple all the way to target; only turns red
  // once you actually go OVER (no intermediate orange "approaching" state).
  const ringColor = over ? C.red : C.accent
  return (
    <div style={{ position:'relative', width:size, height:size, flexShrink:0 }}>
      <svg width={size} height={size} style={{ transform:'rotate(-90deg)' }}>
        <circle cx={size/2} cy={size/2} r={r} fill="none" stroke={C.borderSoft} strokeWidth={stroke} />
        <circle cx={size/2} cy={size/2} r={r} fill="none" stroke={ringColor} strokeWidth={stroke}
          strokeLinecap="round" strokeDasharray={circ} strokeDashoffset={circ * (1 - pct)}
          style={{ transition:'stroke-dashoffset 0.6s cubic-bezier(.4,0,.2,1), stroke 0.3s', filter:`drop-shadow(0 0 6px ${ringColor}66)` }} />
      </svg>
      <div style={{ position:'absolute', inset:0, display:'flex', flexDirection:'column', alignItems:'center', justifyContent:'center' }}>
        <div style={{ fontSize:11, color:over?C.red:C.accent, fontWeight:600, marginBottom:1 }}>
          {over ? `+${Math.abs(remaining)} over` : `${remaining} left`}
        </div>
        <div style={{ fontFamily:F.mono, fontSize:size>=160?38:34, fontWeight:700, color:over?C.red:C.text, lineHeight:1.05, letterSpacing:'-0.02em' }}>{consumed}</div>
        <div style={{ fontSize:11, color:C.textSub, marginTop:2 }}>of {target} kcal</div>
      </div>
    </div>
  )
}

export default function TodayTab({ log, dayPlan, adaptiveTDEE, onUseAutomatic, onSave, setup, allLogs, targetForLog, mealHistory = [], onSaveMealHistory, viewDate, liveDate, customFoods = [], onSaveCustomFood, recipes = [], streaks }) {
  const [local,        setLocal]        = useState(log)
  const [addOpen,      setAddOpen]      = useState(false)
  const [copyDayOpen,  setCopyDayOpen]  = useState(false)
  const [copySourceDate, setCopySourceDate] = useState(() => addDaysStr(viewDate, -1))
  const [calendarMonth, setCalendarMonth] = useState(() => new Date(viewDate + 'T12:00:00'))
  const [foodPickerOpen, setFoodPickerOpen] = useState(false)
  const [mealsExpanded, setMealsExpanded] = useState(false)
  const [coachOpen,     setCoachOpen]     = useState(false)
  const [mf,           setMf]           = useState({ name:'', cals:'', protein:'', carbs:'', fat:'', fiber:'' })
  const [historySearch,setHistorySearch]= useState('')
  const [editIdx,      setEditIdx]      = useState(null)
  const [editForm,     setEditForm]     = useState({})
  const [toast,        setToast]        = useState(null)   // {msg, undo}
  const toastTimer = useRef(null)
  const localRef = useRef(log)
  useEffect(() => { localRef.current = log; setLocal(log) }, [log])
  useEffect(() => () => clearTimeout(toastTimer.current), [])
  const showToast = (msg, undo) => {
    clearTimeout(toastTimer.current)
    setToast({ msg, undo })
    toastTimer.current = setTimeout(() => setToast(null), 5000)
  }

  const editLog = change => {
    const next = change(localRef.current)
    if (onSave(next) === false) return false
    localRef.current = next
    setLocal(next)
    return true
  }
  const upd = (key, value) => editLog(current => ({ ...current, [key]: value }))
  const appendMeals = meals => editLog(current => ({ ...current, meals: [...current.meals, ...meals] }))
  const logMeal = meal => {
    if (!appendMeals([meal])) return false
    onSaveMealHistory?.(meal)
    buzz(12)
    return true
  }
  const resolveLegacy = version => editLog(current => {
    const next = { ...current, ...current.recordReviewVersions?.[version] }
    delete next.recordNeedsReview
    delete next.recordReviewFields
    delete next.recordReviewVersions
    return next
  })

  // food lookup (custom overrides win) — lets DB-logged meals be re-edited
  // by amount with macros recomputed, instead of retyping all five numbers
  const foodById = useMemo(() => {
    const overrides = Object.fromEntries(customFoods.map(f => [f.id, f]))
    const map = {}
    FOOD_DB.forEach(f => { map[f.id] = overrides[f.id] || f })
    customFoods.forEach(f => { if (!map[f.id]) map[f.id] = f })
    return map
  }, [customFoods])
  const recipeById = useMemo(() => Object.fromEntries(recipes.map(r => [r.id, r])), [recipes])

  const stepData = adaptiveTDEE.stepPlan
  const effectiveMacros = useMemo(() => ({calTarget:dayPlan.eatTarget, proteinG:dayPlan.proteinG, carbG:dayPlan.carbG, fatG:dayPlan.fatG, fiberG:dayPlan.fiberG}),[dayPlan.eatTarget,dayPlan.proteinG,dayPlan.carbG,dayPlan.fatG,dayPlan.fiberG])
  const calTarget        = dayPlan.eatTarget

  const insights = useMemo(() => getCoachInsights(setup, local, adaptiveTDEE, effectiveMacros, stepData, viewDate === liveDate, streaks),
    [setup, local, adaptiveTDEE, effectiveMacros, stepData, viewDate, liveDate, streaks])

  const r1 = n => Math.round(n * 10) / 10
  const totalCals    = Math.round(local.meals.reduce((s, m) => s + (+m.cals || 0), 0))
  const totalProtein = r1(local.meals.reduce((s, m) => s + (+m.protein || 0), 0))
  const totalCarbs   = r1(local.meals.reduce((s, m) => s + (+m.carbs || 0), 0))
  const totalFat     = r1(local.meals.reduce((s, m) => s + (+m.fat || 0), 0))
  const totalFiber   = r1(local.meals.reduce((s, m) => s + (+m.fiber || 0), 0))

  const addMeal = () => {
    if (!mf.name || !mf.cals) return
    if (!Number.isFinite(+mf.cals) || +mf.cals <= 0 || ['protein','carbs','fat','fiber'].some(key=>mf[key] && (!Number.isFinite(+mf[key]) || +mf[key]<0))) { alert('Enter positive calories and non-negative macros.'); return }
    const meal = { name: mf.name, cals: +mf.cals, protein: +mf.protein||0, carbs: +mf.carbs||0, fat: +mf.fat||0, fiber: +mf.fiber||0 }
    if (!logMeal(meal)) return
    setMf({ name:'', cals:'', protein:'', carbs:'', fat:'', fiber:'' }); setHistorySearch(''); setAddOpen(false)
  }
  const quickAdd = (meal) => {
    const m = { name: meal.name, cals: +meal.cals, protein: +meal.protein||0, carbs: +meal.carbs||0, fat: +meal.fat||0, fiber: +meal.fiber||0,
      ...(meal.foodId ? { foodId: meal.foodId, amount: meal.amount } : {}),
      ...(meal.recipeId ? { recipeId: meal.recipeId, amount: meal.amount } : {}),
      ...(meal.micros ? { micros: meal.micros } : {}) }
    logMeal(m)
  }
  const removeMeal = index => {
    const removed = localRef.current.meals[index]
    if (!removed) return
    if (!editLog(current => ({ ...current, meals: current.meals.filter((_, i) => i !== index), foodComplete: false }))) return
    setEditIdx(null)
    buzz(10)
    showToast(`Removed ${removed.name}`, () => {
      if (!editLog(current => ({
        ...current,
        meals: [...current.meals.slice(0, index), removed, ...current.meals.slice(index)],
      }))) return
      setEditIdx(null)
      setToast(null)
    })
  }
  const dupMeal = index => {
    const meal = localRef.current.meals[index]
    if (meal && appendMeals([{ ...meal }])) buzz(12)
  }
  const copySourceLog = copySourceDate === viewDate ? local : allLogs.find(l => l.date === copySourceDate)
  const calendarCells = useMemo(() => {
    const first = new Date(calendarMonth.getFullYear(), calendarMonth.getMonth(), 1, 12)
    const start = new Date(first)
    start.setDate(first.getDate() - first.getDay())
    return Array.from({ length: 42 }, (_, i) => {
      const date = new Date(start)
      date.setDate(start.getDate() + i)
      return localDateStr(date)
    })
  }, [calendarMonth])
  const calendarLogFor = date => date === viewDate ? local : allLogs.find(l => l.date === date)
  const calendarCalsFor = date => Math.round((calendarLogFor(date)?.meals || []).reduce((sum, meal) => sum + (+meal.cals || 0), 0))
  const calendarTargetFor = date => {
    return targetForLog(date).calories
  }
  const calendarCalsColor = (date, cals, hasMeals) => {
    if (!hasMeals) return C.textFaint
    return withinCalorieTarget(cals, calendarTargetFor(date)) ? C.good : C.bad
  }
  const copyMealsFromDay = () => {
    if (copySourceDate === viewDate || !copySourceLog?.meals?.length) return
    if (!appendMeals(copySourceLog.meals.map(meal => ({ ...meal })))) return
    setCopyDayOpen(false); buzz(12)
  }
  const yesterdayLog = allLogs.find(l => l.date === addDaysStr(viewDate, -1))
  const copyYesterday = () => {
    if (!yesterdayLog?.meals?.length) return
    appendMeals(yesterdayLog.meals.map(meal => ({ ...meal })))
  }
  const startEdit = idx => {
    const m = local.meals[idx]
    setEditIdx(idx)
    // DB-logged meal (food OR saved recipe) → edit by AMOUNT, macros recompute
    const smart = m.amount != null && ((m.foodId && foodById[m.foodId]) || (m.recipeId && recipeById[m.recipeId]))
    setEditForm(smart ? { smart: true, amount: String(m.amount) } : { smart: false, ...m })
  }
  const saveEdit = () => {
    const m = localRef.current.meals[editIdx]
    if (!m) return
    let replacement
    if (editForm.smart) {
      if (!editForm.amount || +editForm.amount <= 0) return
      replacement = m.recipeId
        ? mealFromRecipe(recipeById[m.recipeId], +editForm.amount)
        : mealFromFood(foodById[m.foodId], +editForm.amount)
    } else {
      replacement = { name: editForm.name, cals: +editForm.cals||0, protein: +editForm.protein||0, carbs: +editForm.carbs||0, fat: +editForm.fat||0, fiber: +editForm.fiber||0 }
    }
    if (editLog(current => ({ ...current, meals: current.meals.map((meal, i) => i === editIdx ? replacement : meal) })))
      setEditIdx(null)
  }
  const mobile = useIsMobile()
  const isToday = viewDate === liveDate
  const niceDate = (() => {
    if (isToday) return 'Today'
    if (viewDate === addDaysStr(liveDate, -1)) return 'Yesterday'
    return new Date(viewDate + 'T12:00:00').toLocaleDateString('en-IN', { weekday: 'short', day: '2-digit', month: 'short' })
  })()

  return (
    <div style={{ padding: mobile ? 12 : 20, display: 'grid', gridTemplateColumns: mobile ? '1fr' : '1fr 1fr', gap: mobile ? 10 : 16, maxWidth: 980, margin: '0 auto' }}>
      {local.recordNeedsReview && <div role="alert" style={{...card(),gridColumn:'1/-1',color:C.orange}}>
        Saved versions disagree on {(local.recordReviewFields||[]).join(', ')} for this day. Review the entries below. Disputed facts are excluded from estimates until confirmed.
        {local.recordReviewVersions ? <>
          <RecordComparison {...local.recordReviewVersions} />
          <button style={btn(false, true)} onClick={() => resolveLegacy('original')}>Use original entries</button>{' '}
          <button style={btn(false, true)} onClick={() => resolveLegacy('imported')}>Use imported entries</button>
        </> : <button style={btn(false, true)} onClick={() => resolveLegacy()}>Confirm reviewed day</button>}
      </div>}

      {/* Calorie Hero — ring + macro stats */}
      <div style={{ ...card({ padding: mobile ? '20px 18px' : '22px 24px', background:'linear-gradient(165deg,#17131f 0%,#0f0d14 100%)', border:`1px solid #2a2433`, borderRadius:RADIUS.hero, boxShadow:`0 1px 2px rgba(0,0,0,0.5), 0 16px 40px -18px ${C.accentGlow}59` }), gridColumn: '1/-1' }}>
          <div style={{ display:'flex', alignItems:'center', gap: mobile ? 18 : 28 }}>
            <CalorieRing consumed={totalCals} target={calTarget} size={mobile ? 138 : 168} />
            <div style={{ flex:1, minWidth:0, display:'grid', gap:13 }}>
              {[
                { label:'Protein', color:C.protein, cur:totalProtein, tgt:effectiveMacros.proteinG },
                { label:'Carbs',   color:C.carbs,   cur:totalCarbs,   tgt:effectiveMacros.carbG },
                { label:'Fat',     color:C.fat,     cur:totalFat,     tgt:effectiveMacros.fatG },
              ].map(({label,color,cur,tgt}) => (
                <div key={label}>
                  <div style={{ display:'flex', justifyContent:'space-between', alignItems:'baseline', marginBottom:5 }}>
                    <span style={{ fontSize:12, color:C.textSub }}>{label}</span>
                    <span style={{ fontFamily:F.mono, fontSize:13, color }}>{cur}<span style={{ color:C.textFaint }}>/{tgt}g</span></span>
                  </div>
                  <div style={{ height:BAR.h, background:BAR.track, borderRadius:3, overflow:'hidden' }}>
                    <div style={{ height:'100%', width:`${tgt>0?Math.min((cur/tgt)*100,100):0}%`, background:color, borderRadius:3, transition:'width 0.4s' }} />
                  </div>
                </div>
              ))}
            </div>
          </div>
          <TargetDetails key={viewDate} plan={dayPlan} energy={adaptiveTDEE} onUseAutomatic={viewDate===liveDate?onUseAutomatic:null} />
      </div>

      {/* Coach Panel — pairs beside Vitals on desktop (full-width on mobile) */}
      <div style={card()}>
        <div style={{ display: 'flex', alignItems: 'center', gap: 10, marginBottom: 16 }}>
          <Icon name="sparkle" size={17} color={C.accent} />
          <div style={{ fontFamily: F.head, fontWeight: 700, fontSize: 15 }}>Coach</div>
          <div style={{ flex: 1 }} />
        </div>
        <div style={{ display: 'grid', gap: 9 }}>
          {(coachOpen ? insights : insights.slice(0, 2)).map((ins, i) => (
            <div key={i} style={{ display:'flex', gap:11, alignItems:'flex-start', background:`${ins.color}14`, borderLeft:`3px solid ${ins.color}`, borderRadius:12, padding:'12px 13px 12px 11px' }}>
              <span style={{ width:7, height:7, borderRadius:'50%', background:ins.color, flexShrink:0, marginTop:5 }} />
              <span style={{ fontSize:13, color:C.text, lineHeight:1.5 }}>{ins.msg}</span>
            </div>
          ))}
          {insights.length > 2 && (
            <button onClick={() => setCoachOpen(o => !o)} style={{ display:'flex', alignItems:'center', gap:6, background:'none', border:'none', color:C.textSub, fontSize:12, fontWeight:500, fontFamily:F.body, cursor:'pointer', padding:'2px 0', marginTop:2 }}>
              {coachOpen ? 'Show less' : `Show ${insights.length - 2} more insights`}
              <Icon name={coachOpen ? 'chevronLeft' : 'chevronRight'} size={13} />
            </button>
          )}
        </div>
      </div>

      {/* Vitals */}
      <div style={card()}>
        <div style={{ fontFamily:F.head, fontWeight:700, fontSize:15, marginBottom:18 }}>Today's Vitals</div>
        <div style={{ display:'grid', gap:14 }}>
          {[{key:'weight',icon:'scale',label:'Weight',unit:'kg',step:'0.1',ph:'73.5'},{key:'sleep',icon:'moon',label:'Sleep',unit:'hrs',step:'0.5',ph:'7.5'},{key:'steps',icon:'steps',label:'Steps',unit:'',step:'100',ph:`${stepData.goal.toLocaleString()}`}].map(({key,icon,label,unit,step,ph}) => (
            <div key={key} style={{display:'flex',alignItems:'center',gap:10}}>
              <span style={{width:26,display:'inline-flex',justifyContent:'center'}}><Icon name={icon} size={18} color={C.textSub} /></span>
              <span style={{color:C.textSub,fontSize:13,flex:1}}>{label}</span>
              <LogNumberInput key={`${viewDate}:${key}`} aria-label={label} step={step} value={local[key]} placeholder={ph} autoCommit={isToday} onCommit={value=>upd(key,value)} style={inp({width:mobile?90:100,textAlign:'right',fontFamily:F.mono,fontSize:15,padding:'8px 12px'})} />
              <span aria-hidden="true" style={{fontSize:12,color:unit?C.textSub:'transparent',width:28,flexShrink:0,textAlign:'left'}}>{unit || '—'}</span>
            </div>
          ))}
        </div>

        {/* Step goal */}
        <div style={{ marginTop:14, paddingTop:14, borderTop:`1px solid ${C.border}` }}>
          <div style={{ display:'flex', justifyContent:'space-between', alignItems:'center', marginBottom:6 }}>
            <span style={{fontSize:12,color:C.textSub}}>Step goal today</span>
            <span style={{fontFamily:F.mono,fontSize:14,color:stepData.extra>0?C.orange:C.accent}}>{stepData.goal.toLocaleString()} steps</span>
          </div>
          {stepData.reason && <div style={{fontSize:11,color:C.orange,background:'rgba(240,150,77,0.1)',borderRadius:8,padding:'7px 11px',borderLeft:`3px solid ${C.orange}`,marginBottom:6}}>{stepData.reason}</div>}
          {local.steps != null && <>
            <div style={{height:4,background:C.border,borderRadius:2}}><div style={{height:'100%',width:`${(stepData.goal>0?Math.min((local.steps/stepData.goal)*100,100):100)}%`,background:local.steps>=stepData.goal?C.accent:C.purple,borderRadius:2}} /></div>
            <div style={{fontSize:11,color:C.textSub,marginTop:4,textAlign:'right'}}>{local.steps.toLocaleString()} / {stepData.goal.toLocaleString()}</div>
          </>}
        </div>
        {local.sleep != null && (
          <div style={{ marginTop:14, paddingTop:14, borderTop:`1px solid ${C.border}` }}>
            <div style={{...LBL,marginBottom:8}}>Sleep Quality</div>
            <div style={{display:'flex',gap:8}}>{['Poor','OK','Good','Great'].map(q => <button key={q} style={{...btn(local.sleepQuality===q,true),flex:1,padding:'5px 0',fontSize:12}} onClick={()=>upd('sleepQuality',q)}>{q}</button>)}</div>
          </div>
        )}
      </div>

      {/* Meals */}
      <div style={{...card(),gridColumn:'1/-1'}}>
        <div style={{display:'flex',justifyContent:'space-between',alignItems:'center',marginBottom:16}}>
          <div style={{display:'flex',alignItems:'center',gap:12}}>
            <div style={{fontFamily:F.head,fontWeight:700,fontSize:15}}>Meals</div>
          </div>
          <div style={{display:'flex',gap:8,flexWrap:'wrap'}}>
            {yesterdayLog?.meals?.length > 0 && <button style={btn(false,true)} onClick={copyYesterday} title="Copy all of yesterday's meals">⧉ Yesterday</button>}
            {<button style={btn(false,true)} onClick={() => { const previous = addDaysStr(viewDate, -1); setCopySourceDate(previous); setCalendarMonth(new Date(previous + 'T12:00:00')); setCopyDayOpen(o => !o) }} title="Copy all meals from another day">Copy day</button>}
            {<button style={btn(true,true)} onClick={()=>setAddOpen(o=>!o)}>+ Add Meal</button>}
          </div>
        </div>

        {copyDayOpen && (
          <div style={{...card({background:'rgba(255,255,255,0.02)',marginBottom:16})}}>
            <div style={{fontSize:12,color:C.textSub,marginBottom:10}}>Copy every meal from a specific logged day into {niceDate}. Existing meals will be kept.</div>
            <div style={{display:'flex',gap:14,alignItems:'flex-start',flexWrap:'wrap'}}>
              <div style={{width:'min(100%, 360px)'}}>
                <div style={{display:'flex',alignItems:'center',justifyContent:'space-between',marginBottom:8}}>
                  <label style={LBL}>Source day</label>
                  <span style={{fontFamily:F.mono,fontSize:11,color:C.textSub}}>{fmtDate(copySourceDate)}</span>
                </div>
                <div style={{background:'rgba(10,10,12,0.72)',border:`1px solid ${C.borderSoft}`,borderRadius:12,padding:10,boxSizing:'border-box',width:'100%'}}>
                  <div style={{display:'flex',alignItems:'center',justifyContent:'space-between',marginBottom:8}}>
                    <button type="button" aria-label="Previous month" onClick={()=>setCalendarMonth(d=>new Date(d.getFullYear(),d.getMonth()-1,1,12))} style={{...btn(false,true),padding:'4px 9px'}}>‹</button>
                    <span style={{fontFamily:F.head,fontWeight:700,fontSize:13}}>{calendarMonth.toLocaleDateString('en-IN',{month:'long',year:'numeric'})}</span>
                    <button type="button" aria-label="Next month" onClick={()=>setCalendarMonth(d=>new Date(d.getFullYear(),d.getMonth()+1,1,12))} style={{...btn(false,true),padding:'4px 9px'}}>›</button>
                  </div>
                  <div style={{display:'grid',gridTemplateColumns:'repeat(7,minmax(0,1fr))',gap:4,marginBottom:4}}>
                    {DAY_NAMES.map(day=><div key={day} style={{textAlign:'center',fontSize:9,color:C.textFaint,fontFamily:F.mono}}>{day.slice(0,1)}</div>)}
                  </div>
                  <div style={{display:'grid',gridTemplateColumns:'repeat(7,minmax(0,1fr))',gap:4}}>
                    {calendarCells.map(date => {
                      const d = new Date(date + 'T12:00:00')
                      const inMonth = d.getMonth() === calendarMonth.getMonth()
                      if (!inMonth) return <div key={date} aria-hidden="true" style={{minHeight:42}} />
                      const future = date > liveDate
                      const sameDay = date === viewDate
                      const cals = calendarCalsFor(date)
                      const dayLog = calendarLogFor(date)
                      const hasMeals = !!dayLog?.meals?.length
                      const selected = date === copySourceDate
                      const calsColor = calendarCalsColor(date, cals, hasMeals)
                      return <button key={date} type="button" disabled={future || sameDay || !hasMeals}
                        onClick={()=>setCopySourceDate(date)}
                        title={hasMeals ? `${fmtDate(date)} · ${cals} kcal` : 'No meals logged'}
                        style={{minHeight:42,width:'100%',boxSizing:'border-box',padding:'4px 2px',borderRadius:8,border:`1px solid ${selected?C.accent:'transparent'}`,background:selected?'rgba(167,139,250,0.16)':'transparent',color:inMonth?C.text:C.textFaint,opacity:future||sameDay||!hasMeals?0.38:1,cursor:future||sameDay||!hasMeals?'default':'pointer',fontFamily:F.body,display:'flex',flexDirection:'column',alignItems:'center',justifyContent:'center'}}>
                        <div style={{fontSize:12,fontWeight:selected?700:500}}>{d.getDate()}</div>
                        <div style={{fontFamily:F.mono,fontSize:8,lineHeight:1,color:calsColor,marginTop:2,whiteSpace:'nowrap'}}>{hasMeals?`${cals} kcal`:'—'}</div>
                      </button>
                    })}
                  </div>
                </div>
              </div>
              <div style={{display:'flex',gap:8,alignItems:'center',alignSelf:'flex-end',paddingBottom:10}}>
                <button style={{...btn(true,true),opacity:copySourceLog?.meals?.length && copySourceDate !== viewDate ? 1 : 0.45}} disabled={!copySourceLog?.meals?.length || copySourceDate === viewDate} onClick={copyMealsFromDay}>Copy meals</button>
                <button style={btn(false,true)} onClick={()=>setCopyDayOpen(false)}>Cancel</button>
              </div>
            </div>
            {copySourceDate === viewDate
              ? <div style={{fontSize:11,color:C.orange,marginTop:8}}>Choose a different day.</div>
              : !copySourceLog?.meals?.length && <div style={{fontSize:11,color:C.orange,marginTop:8}}>No meals are logged on that day.</div>}
          </div>
        )}

        {/* Add meal panel */}
        {addOpen && (
          <div style={{...card({background:'rgba(255,255,255,0.02)',marginBottom:16})}}>
            {mealHistory.length > 0 && (
              <div style={{marginBottom:16}}>
                <div style={{display:'flex',alignItems:'center',gap:10,marginBottom:10}}>
                  <div style={{fontSize:11,color:C.textSub,fontWeight:600,letterSpacing:'0.08em',textTransform:'uppercase',whiteSpace:'nowrap'}}>Quick Add</div>
                  <input style={inp({flex:1,padding:'6px 12px',fontSize:12})} placeholder="Search previous meals…" value={historySearch} onChange={e=>setHistorySearch(e.target.value)} />
                </div>
                <div style={{display:'flex',flexWrap:'wrap',gap:8,maxHeight:130,overflowY:'auto'}}>
                  {mealHistory.filter(m=>!historySearch||m.name.toLowerCase().includes(historySearch.toLowerCase())).slice(0,historySearch?20:8).map((m,i) => (
                    <button key={i} onClick={()=>quickAdd(m)} style={{display:'flex',alignItems:'center',gap:8,background:'rgba(255,255,255,0.03)',border:`1px solid ${C.border}`,borderRadius:8,padding:'7px 12px',cursor:'pointer',fontFamily:F.body,transition:'all 0.15s',textAlign:'left'}}
                      onMouseEnter={e=>{e.currentTarget.style.borderColor=C.accent;e.currentTarget.style.background='rgba(167,139,250,0.08)'}}
                      onMouseLeave={e=>{e.currentTarget.style.borderColor=C.border;e.currentTarget.style.background='#13151e'}}>
                      <div>
                        <div style={{fontSize:13,color:C.text,maxWidth:180,overflow:'hidden',textOverflow:'ellipsis',whiteSpace:'nowrap'}}>{m.name}</div>
                        <div style={{fontSize:11,color:C.textSub,marginTop:2}}>
                          <span style={{color:C.accent}}>{m.cals} kcal</span>
                          <span style={{margin:'0 4px',color:C.border}}>·</span>
                          <span style={{color:C.orange}}>{m.protein}g P</span>
                          {m.count > 1 && <span style={{marginLeft:6,color:C.purple,fontSize:10}}>×{m.count}</span>}
                        </div>
                      </div>
                    </button>
                  ))}
                </div>
                <div style={{borderTop:`1px solid ${C.border}`,marginTop:12,paddingTop:12,fontSize:11,color:C.textSub}}>Or enter manually:</div>
              </div>
            )}
            <div style={{display:'flex',gap:10,alignItems:'center',marginBottom:12}}>
              <button style={{...btn(true,true),flex:'0 0 auto',display:'inline-flex',alignItems:'center',gap:7}} onClick={()=>setFoodPickerOpen(true)}><Icon name="apple" size={14} /> From Food Database</button>
              <span style={{fontSize:11,color:C.textFaint}}>or enter manually below</span>
            </div>
            <div style={{display:'grid',gridTemplateColumns:mobile?'repeat(3,minmax(0,1fr))':'2fr 1fr 1fr 1fr 1fr 1fr',gap:10,marginBottom:12}}>
              {[{k:'name',label:'Food / Meal',ph:'Chicken breast 200g',type:'text'},{k:'cals',label:'Calories',ph:'330',type:'number'},{k:'protein',label:'Protein (g)',ph:'62',type:'number'},{k:'carbs',label:'Carbs (g)',ph:'0',type:'number'},{k:'fat',label:'Fat (g)',ph:'7',type:'number'},{k:'fiber',label:'Fibre (g)',ph:'0',type:'number'}].map(({k,label,ph,type}) => (
                <div key={k} style={mobile&&k==='name'?{gridColumn:'1/-1'}:undefined}><label style={LBL}>{label}</label><input aria-label={label} style={inp()} type={type} inputMode={type==='number'?'decimal':undefined} value={mf[k]} placeholder={ph} onChange={e=>setMf(p=>({...p,[k]:e.target.value}))} /></div>
              ))}
            </div>
            <div style={{display:'flex',gap:10}}><button style={btn(true,true)} onClick={addMeal}>Add</button><button style={btn(false,true)} onClick={()=>{setAddOpen(false);setHistorySearch('')}}>Cancel</button></div>
          </div>
        )}

        {foodPickerOpen && (
          <FoodPicker
            customFoods={customFoods}
            recipes={recipes}
            onPick={meal => { if (logMeal(meal)) { setFoodPickerOpen(false); setAddOpen(false) } }}
            onAddCustom={onSaveCustomFood}
            onClose={()=>setFoodPickerOpen(false)}
          />
        )}

        {local.meals.length === 0 ? (
          <div style={{textAlign:'center',padding:'40px 0',color:C.textSub,fontSize:14}}>No meals logged yet — add your first!</div>
        ) : (<>
          {/* Collapsible summary bar */}
          <button onClick={()=>setMealsExpanded(e=>!e)} style={{ width:'100%', display:'flex', alignItems:'center', justifyContent:'space-between', background:'rgba(255,255,255,0.02)', border:`1px solid ${C.borderSoft}`, borderRadius:12, padding:'12px 14px', cursor:'pointer', fontFamily:F.body, marginBottom: mealsExpanded ? 10 : 0 }}>
            <span style={{ display:'flex', alignItems:'center', gap:9 }}>
              <span style={{ fontSize:13, color:C.text, fontWeight:600 }}>{local.meals.length} {local.meals.length===1?'item':'items'}</span>
              <span style={{ fontSize:12, color:C.textSub, fontFamily:F.mono }}>{totalCals} kcal · {totalProtein}P / {totalCarbs}C / {totalFat}F</span>
            </span>
            <span style={{ color:C.textSub, fontSize:13, transition:'transform 0.2s', transform: mealsExpanded?'rotate(180deg)':'none' }}>▾</span>
          </button>

          {mealsExpanded && <>
          <div style={{display:'grid',gridTemplateColumns:mobile?'1.6fr 0.8fr 0.8fr 84px':'2fr 1fr 1fr 1fr 1fr 96px',gap:8,padding:'4px 10px',fontSize:10.5,color:C.textSub,textTransform:'uppercase',letterSpacing:'0.07em'}}>
            {(mobile?['Food','Cals','Prot','']:['Food','Calories','Protein','Carbs','Fat','']).map(h=><span key={h}>{h}</span>)}
          </div>
          {local.meals.map((m,i) => editIdx === i ? (
            editForm.smart ? (
              // Smart edit: change the AMOUNT, macros recompute from the food DB / recipe
              (() => {
                const recipe = m.recipeId ? recipeById[m.recipeId] : null
                const food   = !recipe ? foodById[m.foodId] : null
                const amt    = editForm.amount && +editForm.amount > 0 ? +editForm.amount : null
                const prev   = amt ? (recipe ? mealFromRecipe(recipe, amt) : computeFoodMacros(food, amt)) : null
                return (
                  <div key={i} style={{background:'rgba(255,255,255,0.02)',borderRadius:8,marginBottom:6,padding:'12px',border:`1px solid ${C.accent}33`}}>
                    <div style={{fontSize:13,fontWeight:600,marginBottom:9}}>{recipe ? recipe.name : food.name}</div>
                    <div style={{display:'flex',alignItems:'center',gap:10,marginBottom:10,flexWrap:'wrap'}}>
                      <input style={inp({width:110,textAlign:'center',fontFamily:F.mono,fontSize:15,padding:'8px 10px'})} type="number" inputMode="decimal" autoFocus value={editForm.amount}
                        onChange={e=>setEditForm(p=>({...p,amount:e.target.value}))} onKeyDown={e=>e.key==='Enter'&&saveEdit()} />
                      <span style={{fontSize:12,color:C.textSub}}>{recipe ? 'servings' : UNIT_LABEL[food.unit]||food.unit}</span>
                      {prev && <span style={{fontFamily:F.mono,fontSize:12.5,color:C.accent,marginLeft:'auto'}}>{prev.cals} kcal · {prev.protein}P / {prev.carbs}C / {prev.fat}F</span>}
                    </div>
                    <div style={{display:'flex',gap:8,alignItems:'center'}}>
                      <button style={btn(true,true)} onClick={saveEdit}>Save</button>
                      <button style={btn(false,true)} onClick={()=>setEditIdx(null)}>Cancel</button>
                      <button style={{background:'none',border:'none',color:C.textSub,cursor:'pointer',fontSize:11,marginLeft:'auto',fontFamily:F.body}}
                        onClick={()=>setEditForm({smart:false,...m})}>edit values manually</button>
                    </div>
                  </div>
                )
              })()
            ) : (
            // Manual edit row
            <div key={i} style={{background:'rgba(255,255,255,0.02)',borderRadius:8,marginBottom:6,padding:'10px',border:`1px solid ${C.accent}33`}}>
              <div style={{display:'grid',gridTemplateColumns:mobile?'repeat(5,minmax(0,1fr))':'2fr 1fr 1fr 1fr 1fr 1fr',gap:8,marginBottom:8}}>
                {[{k:'name',ph:'Food',type:'text'},{k:'cals',ph:'Cal',type:'number'},{k:'protein',ph:'P(g)',type:'number'},{k:'carbs',ph:'C(g)',type:'number'},{k:'fat',ph:'F(g)',type:'number'},{k:'fiber',ph:'Fib(g)',type:'number'}].map(({k,ph,type}) => (
                  <input key={k} style={inp({padding:'7px 8px',fontSize:13,...(mobile&&k==='name'?{gridColumn:'1/-1'}:{})})} type={type} inputMode={type==='number'?'decimal':undefined} value={editForm[k]??''} placeholder={ph} onChange={e=>setEditForm(p=>({...p,[k]:e.target.value}))} />
                ))}
              </div>
              <div style={{display:'flex',gap:8}}><button style={btn(true,true)} onClick={saveEdit}>Save</button><button style={btn(false,true)} onClick={()=>setEditIdx(null)}>Cancel</button></div>
            </div>
            )
          ) : (
            <div key={i} style={{display:'grid',gridTemplateColumns:mobile?'1.6fr 0.8fr 0.8fr 84px':'2fr 1fr 1fr 1fr 1fr 96px',gap:8,padding:'12px 10px',background:'rgba(255,255,255,0.02)',borderRadius:8,marginBottom:6,alignItems:'center',fontSize:mobile?13:14}}>
              <span style={{overflow:'hidden',textOverflow:'ellipsis',whiteSpace:'nowrap'}}>{m.name}</span>
              <span style={{fontFamily:F.mono,color:C.accent}}>{m.cals}</span>
              <span style={{fontFamily:F.mono,color:C.orange}}>{m.protein}g</span>
              {!mobile && <span style={{fontFamily:F.mono,color:C.blue}}>{m.carbs}g</span>}
              {!mobile && <span style={{fontFamily:F.mono,color:C.textSub}}>{m.fat}g</span>}
              <div style={{display:'flex',gap:2,justifyContent:'flex-end'}}>
                <button onClick={()=>dupMeal(i)} title="Log this again" style={{background:'none',border:'none',color:C.textSub,cursor:'pointer',fontSize:14,padding:'4px 5px',lineHeight:1}}
                  onMouseEnter={e=>e.currentTarget.style.color=C.teal} onMouseLeave={e=>e.currentTarget.style.color=C.textSub}>⧉</button>
                <button aria-label={"Edit " + m.name} onClick={()=>startEdit(i)} style={{background:'none',border:'none',color:C.textSub,cursor:'pointer',fontSize:15,padding:'4px 5px',lineHeight:1}}
                  onMouseEnter={e=>e.currentTarget.style.color=C.accent} onMouseLeave={e=>e.currentTarget.style.color=C.textSub}>✎</button>
                <button aria-label={"Remove " + m.name} onClick={()=>removeMeal(i)} style={{background:'none',border:'none',color:C.textSub,cursor:'pointer',fontSize:19,padding:'4px 5px',lineHeight:1}}
                  onMouseEnter={e=>e.currentTarget.style.color=C.red} onMouseLeave={e=>e.currentTarget.style.color=C.textSub}>×</button>
              </div>
            </div>
          ))}
          </>}
          <div style={{fontSize:12,color:C.textSub,marginTop:12,textAlign:'right'}}>Fibre <span style={{fontFamily:F.mono,color:C.fiber}}>{totalFiber}/{effectiveMacros.fiberG}g</span></div>
        </>)}
      </div>

      {/* Undo toast */}
      {toast && (
        <div style={{ position:'fixed', left:'50%', transform:'translateX(-50%)',
          bottom: mobile ? 'calc(92px + env(safe-area-inset-bottom, 0px))' : 28, zIndex:300,
          background:C.surfaceAlt, border:`1px solid ${C.border}`, borderRadius:13, padding:'11px 16px',
          display:'flex', gap:14, alignItems:'center', boxShadow:SHADOW, maxWidth:'92vw', animation:'fadeUp 0.2s ease' }}>
          <span style={{ fontSize:12.5, color:C.text, overflow:'hidden', textOverflow:'ellipsis', whiteSpace:'nowrap' }}>{toast.msg}</span>
          {toast.undo && <button onClick={toast.undo} style={{ background:'none', border:'none', color:C.accent, fontWeight:700, fontSize:12.5, cursor:'pointer', fontFamily:F.body, letterSpacing:'0.04em', flexShrink:0 }}>UNDO</button>}
        </div>
      )}
    </div>
  )
}
