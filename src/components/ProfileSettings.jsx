import { useState } from 'react'
import { C, F, card, btn, inp, LBL } from '../lib/theme'
import { Icon } from '../lib/icons'
import { ENGINE_CONST } from '../lib/cutEngine'
import { accountTimeZone, today } from '../lib/calendar'
import { Comparison } from './RecordComparison'
import { bodyFatGoalWeight } from '../lib/modelInputs'

const ACTIVITY = [
  { id: 'sed',    label: 'Sedentary — desk job, no exercise',      mult: 1.15  },
  { id: 'light',  label: 'Light — 1–3x/week training',            mult: 1.30  },
  { id: 'mod',    label: 'Moderate — 3–5x/week training',         mult: 1.45  },
  { id: 'active', label: 'Very Active — 6–7x/week hard training', mult: 1.60  },
  { id: 'extra',  label: 'Athlete — 2x/day or physical job',      mult: 1.75  },
]

export default function ProfileSettings({ issues=[], saveError, userEmail, onSave, existing, anchor, activeGoal, onCancel, onLogout, onReset, onExport, buildId }) {
  const zone = existing ? accountTimeZone(existing) : Intl.DateTimeFormat().resolvedOptions().timeZone
  const [saving, setSaving] = useState(false)
  const [goalEdited, setGoalEdited] = useState(false)
  const selectedGoal = activeGoal?.profile ?? existing
  const [f, setF] = useState({
    ...existing,
    goalSource: selectedGoal?.goalSource,
    name: existing?.name ?? userEmail?.split('@')[0] ?? '', age: existing?.age ?? '', height: existing?.height ?? '',
    sex: existing?.sex ?? 'male', activity: existing?.activity ?? 'mod',
    startWeight: existing?.startWeight ?? '', startBF: existing?.startBF ?? '', goalBF: selectedGoal?.goalBF ?? 12, goalWeight: selectedGoal?.goalSource === 'starting_body_fat' ? '' : selectedGoal?.goalWeight ?? '',
    timeZone: zone,
    startDate: existing?.startDate ?? today(zone), cutLength: existing?.cutLength ?? 60, stepGoal: existing?.stepGoal ?? 10000, userMaxStepBudget: existing?.userMaxStepBudget ?? ENGINE_CONST.DEFAULT_MAX_STEP_BUDGET,
    manualCalTarget: existing?.manualCalTarget ?? '',
  })
  const set = (k, v) => {
    if (['goalWeight', 'goalBF', 'startWeight', 'startBF', 'startDate'].includes(k)) setGoalEdited(true)
    setF(p => ({ ...p, [k]: v, ...(k === 'goalWeight' ? { goalSource:v === '' ? 'starting_body_fat' : 'scale' } : {}) }))
  }
  const goalAnchor = !f.goalWeight && anchor?.date >= f.startDate ? anchor : { weight:f.startWeight, bf:f.startBF }
  const lbm = goalAnchor.weight && goalAnchor.bf ? goalAnchor.weight * (1 - goalAnchor.bf / 100) : null
  const goalW = +f.goalWeight || bodyFatGoalWeight(goalAnchor.weight, goalAnchor.bf, f.goalBF)
  const fatLose = goalW ? Math.round((goalAnchor.weight - goalW) * 10) / 10 : null
  const wkRate  = fatLose ? Math.round(fatLose / ((f.cutLength || 60) / 7) * 100) / 100 : null
  return (
    <div style={{ background: C.bg, minHeight: '100vh', fontFamily: F.body, color: C.text, padding: '40px 20px' }}>
      <div style={{ maxWidth: 640, margin: '0 auto' }}>
        <div style={{ fontFamily: F.head, fontSize: 28, fontWeight: 800, marginBottom: 6 }}>{existing ? 'Edit Profile' : 'Setup Your Profile'}</div>
        <div style={{ color: C.textSub, fontSize: 14, marginBottom: 36 }}>These numbers power your adaptive TDEE and coaching.</div>
        {issues.length>0&&existing&&<div role="alert" style={{...card(),color:C.orange,marginBottom:20}}>{issues.join(' ')}</div>}
        {saveError && <div role="alert" style={{ ...card(), color: C.red }}>{saveError}</div>}
        {existing?.profileConflicts?.length > 0 && <section style={{ ...card(), marginBottom: 16 }}>
          <Comparison rows={existing.profileConflicts} left="Original profile" right="Imported profile" />
          <button type="button" style={btn(false, true)} onClick={() => setF(p => ({
            ...p, ...Object.fromEntries(existing.profileConflicts.map(({ key, original }) => [key, original ?? ''])),
          }))}>Use original values</button>{' '}
          <button type="button" style={btn(false, true)} onClick={() => setF(p => ({ ...p, ...existing.profileImportedValues }))}>Use imported values</button>
        </section>}
        <div style={{ display: 'grid', gap: 24 }}>
          <div><label style={LBL}>Your Name</label><input style={inp({ maxWidth: 260 })} value={f.name} placeholder="Vishudh" onChange={e => set('name', e.target.value)} /></div>
          <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fit,minmax(100px,1fr))', gap: 14 }}>
            <div><label style={LBL}>Age</label><input style={inp()} type="number" inputMode="decimal" value={f.age} placeholder="22" onChange={e => set('age', e.target.value)} /></div>
            <div><label style={LBL}>Height (cm)</label><input style={inp()} type="number" inputMode="decimal" value={f.height} placeholder="175" onChange={e => set('height', e.target.value)} /></div>
            <div><label style={LBL}>Sex</label><select style={inp()} value={f.sex} onChange={e => set('sex', e.target.value)}><option value="male">Male</option><option value="female">Female</option></select></div>
          </div>
          <div><label style={LBL}>Activity Level</label><div style={{ display: 'grid', gap: 8 }}>{ACTIVITY.map(a => <button key={a.id} style={{ ...btn(f.activity === a.id), textAlign: 'left', width: '100%', padding: '11px 16px' }} onClick={() => set('activity', a.id)}>{a.label}</button>)}</div></div>
          <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fit,minmax(100px,1fr))', gap: 14 }}>
            <div><label style={LBL}>Start Weight (kg)</label><input style={inp()} type="number" inputMode="decimal" step="0.1" value={f.startWeight} placeholder="74.0" onChange={e => set('startWeight', e.target.value)} /></div>
            <div><label style={LBL}>Start Body Fat %</label><input style={inp()} type="number" inputMode="decimal" step="0.1" value={f.startBF} placeholder="20" onChange={e => set('startBF', e.target.value)} /></div>
            <div><label style={LBL}>Goal Body Fat %</label><input style={inp()} type="number" inputMode="decimal" step="0.1" value={f.goalBF} placeholder="12" onChange={e => set('goalBF', e.target.value)} /></div>
            <div><label style={LBL}>Target Scale Weight (kg)</label><input aria-label="Target Scale Weight (kg)" style={inp()} type="number" inputMode="decimal" step="0.1" value={f.goalWeight} placeholder="Optional" onChange={e => set('goalWeight', e.target.value)} /><div style={{fontSize:11,color:C.textSub,marginTop:6}}>Uses this goal when set; leave blank to calculate from goal body fat and your latest anchor.</div></div>
          </div>
          {goalW && (
            <div style={card({ background: '#0a1209', borderColor: '#1a2f12', display: 'grid', gridTemplateColumns: 'repeat(2,1fr)', textAlign: 'center', gap: 12 })}>
              {[{val:goalW,unit:'kg',label:'Goal Weight',color:C.accent},{val:fatLose,unit:'kg',label:'Weight to Lose',color:C.orange},{val:lbm?.toFixed(1),unit:'kg',label:'Lean Mass',color:C.blue},{val:wkRate,unit:'kg/wk',label:'Target Rate',color:C.purple}].map(({val,unit,label,color}) => (
                <div key={label}><div style={{fontFamily:F.mono,fontSize:22,fontWeight:700,color,lineHeight:1}}>{val}</div><div style={{fontSize:10,color:C.textSub,marginTop:3,textTransform:'uppercase',letterSpacing:'0.08em'}}>{unit}</div><div style={{fontSize:11,color:C.textSub,marginTop:5}}>{label}</div></div>
              ))}
            </div>
          )}
          <div style={{ maxWidth: 240 }}><label style={LBL}>Base Daily Step Goal</label><input style={inp()} type="number" inputMode="decimal" step="500" value={f.stepGoal} placeholder="10000" onChange={e => set('stepGoal', e.target.value)} /><div style={{ fontSize: 11, color: C.textSub, marginTop: 6 }}>Use your usual daily steps as the baseline; extra completed steps earn food</div></div>
          <div style={{ maxWidth: 240 }}><label style={LBL}>Maximum Step Budget</label><input style={inp()} type="number" inputMode="decimal" step="500" value={f.userMaxStepBudget} placeholder="14000" onChange={e => set('userMaxStepBudget', e.target.value)} /><div style={{ fontSize: 11, color: C.textSub, marginTop: 6 }}>Fitness goals are capped here and at 4,000 above the usual baseline.</div></div>
          <div style={card({ background: '#0c0e14' })}>
            <div style={{ fontFamily: F.head, fontWeight: 700, fontSize: 15, marginBottom: 6 }}>Manual Calorie Target</div>
            <div style={{ fontSize: 12, color: C.textSub, marginBottom: 14 }}>Override adaptive TDEE with a fixed number. Leave blank to use the calculated target.</div>
            <div style={{ display: 'flex', alignItems: 'center', gap: 12 }}>
              <input style={inp({ maxWidth: 160, fontFamily: F.mono })} type="number" inputMode="decimal" value={f.manualCalTarget} placeholder="e.g. 1800" onChange={e => set('manualCalTarget', e.target.value)} />
              <span style={{ fontSize: 12, color: C.textSub }}>kcal/day</span>
              {f.manualCalTarget && <button style={btn(false, true)} onClick={() => set('manualCalTarget', '')}>Clear</button>}
            </div>
          </div>
          <div style={{ display: 'flex', gap: 14, flexWrap: 'wrap' }}>
            <div style={{ width: 200 }}><label style={LBL}>Cut Start Date</label><input style={inp()} type="date" value={f.startDate} onChange={e => set('startDate', e.target.value)} /></div>
            <div style={{ width: 160 }}><label style={LBL}>Cut Length (days)</label><input style={inp()} type="number" inputMode="decimal" step="7" value={f.cutLength} placeholder="60" onChange={e => set('cutLength', e.target.value)} /><div style={{ fontSize: 11, color: C.textSub, marginTop: 6 }}>A missed deadline triggers a review; maintenance begins after the goal is confirmed</div></div>
          </div>
          <label style={{ maxWidth: 280 }}>
            <span style={LBL}>Logging time zone</span>
            <input style={inp()} value={f.timeZone} placeholder="Asia/Kolkata" onChange={event => set('timeZone', event.target.value.trim())} />
            <span style={{ fontSize: 12, color: C.textSub }}>Use an IANA time zone such as Asia/Kolkata or America/New_York.</span>
          </label>
          <div style={{ display: 'flex', gap: 12 }}>
            <button disabled={saving} style={{ ...btn(true), flex: 1, fontSize: 15, padding: '13px 0' }} onClick={async () => {
              setSaving(true)
              try {
                const next = { ...f }
                if (activeGoal?.anchorGoalActive && !goalEdited) {
                  // Editing name, calories or activity must retain the saved
                  // anchor selection instead of converting its displayed goal.
                  for (const key of ['goalWeight', 'goalBF', 'goalSource']) next[key] = existing?.[key]
                } else if (f.goalSource === 'starting_body_fat' && f.goalWeight === '' && !f.startBF) {
                  next.goalWeight = existing?.goalWeight ?? goalW
                }
                await onSave(next, { goalEdited })
              } finally { setSaving(false) }
            }}>{saving ? 'Saving…' : existing ? 'Save Changes' : 'Start My Cut'}</button>
            {existing && onCancel && <button style={btn()} onClick={onCancel}>Cancel</button>}
            {!onCancel && onLogout && <button style={btn()} onClick={onLogout}>Sign Out</button>}
          </div>
          {existing && onExport && (
            <div style={{ marginTop: 8, paddingTop: 16, borderTop: `1px solid ${C.borderSoft}` }}>
              <label style={LBL}>Your Data</label>
              <div style={{ display: 'flex', gap: 10 }}>
                <button style={{ ...btn(false), flex: 1 }} onClick={() => onExport('json')}>⬇ Full backup (JSON)</button>
                <button style={{ ...btn(false), flex: 1 }} onClick={() => onExport('csv')}>⬇ Daily logs (CSV)</button>
              </div>
            </div>
          )}
          {existing && onReset && (
            <div style={{ marginTop: 8, paddingTop: 16, borderTop: `1px solid ${C.borderSoft}` }}>
              <button disabled={saving} style={{ ...btn(false), width: '100%', color: C.red, borderColor: `${C.red}44`, display:'inline-flex', alignItems:'center', justifyContent:'center', gap:8 }} onClick={onReset}>
                <Icon name="ban" size={15} color={C.red} /> Reset all data & start fresh
              </button>
              <div style={{ fontSize: 11, color: C.textFaint, marginTop: 8, textAlign: 'center' }}>Wipes logs, logged meals, meal history, workouts, settings, and progress photos. Saved recipes stay. Cannot be undone.</div>
            </div>
          )}
          <div style={{ color: C.textSub, fontSize: 12 }}>Build {buildId}</div>
        </div>
      </div>
    </div>
  )
}
