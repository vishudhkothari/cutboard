import { useState } from 'react'
import { C, F, btn, inp, LBL, useIsMobile } from '../lib/theme'
import { Icon } from '../lib/icons'
import { FOOD_DB, FOOD_CATS, computeFoodMacros, mealFromFood, mealFromRecipe } from '../lib/foodDB'
import { addMicros } from '../lib/nutrientEngine'

export const UNIT_LABEL = { g:'grams', ml:'ml', piece:'pieces', scoop:'scoops', cup:'cups', tbsp:'tbsp', serving:'servings' }

export function FoodPicker({ customFoods = [], recipes = [], onPick, onAddCustom, onClose }) {
  const _mobile = useIsMobile()
  const [search, setSearch] = useState('')
  const [cat, setCat]       = useState('All')
  const [selected, setSelected] = useState(null)
  const [amount, setAmount] = useState('')
  const [showCustom, setShowCustom] = useState(false)
  const [saving, setSaving] = useState(false)
  const [saveError, setSaveError] = useState('')
  const [editingId, setEditingId] = useState(null)  // id of food being edited (null = new)
  const [cf, setCf] = useState({ name:'', kcal:'', protein:'', carbs:'', fat:'', fiber:'', micros:'', unit:'g' })

  // custom foods override built-ins with the same id
  const overrides = Object.fromEntries(customFoods.map(f => [f.id, f]))
  const merged = FOOD_DB.map(f => overrides[f.id] || f)
  const customOnly = customFoods.filter(f => !FOOD_DB.some(b => b.id === f.id))
  // saved recipes surface as one-tap foods, per serving
  const recipeFoods = recipes.map(r => ({
    id: r.id, name: r.name, cat: 'My Meals',
    kcal: r.perServing.cals, protein: r.perServing.protein, fiber: r.perServing.fiber || 0,
    unit: 'serving', isRecipe: true, recipe: r,
  }))
  const allFoods = [...recipeFoods, ...merged, ...customOnly]
  const cats = recipes.length ? ['All', 'My Meals', ...FOOD_CATS] : ['All', ...FOOD_CATS]
  const list = allFoods.filter(f =>
    (cat==='All' || f.cat===cat) && f.name.toLowerCase().includes(search.toLowerCase())
  )

  // default amount when selecting
  const selectFood = f => {
    setSelected(f)
    setAmount(f.unit==='g'||f.unit==='ml' ? '100' : '1')
  }

  // open editor pre-filled with a food's current values
  const editFood = (f, e) => {
    e.stopPropagation()
    setEditingId(f.id)
    setCf({ name:f.name, kcal:String(f.kcal), protein:String(f.protein), carbs:String(f.carbs), fat:String(f.fat), fiber:String(f.fiber||0), micros:f.micros ? JSON.stringify(f.micros) : '', unit:f.unit })
    setShowCustom(true)
  }

  const macros = selected && amount ? (
    selected.isRecipe
      ? (() => { const m = mealFromRecipe(selected.recipe, +amount); return { cals: m.cals, protein: m.protein, carbs: m.carbs, fat: m.fat, fiber: m.fiber, grams: null } })()
      : computeFoodMacros(selected, +amount)
  ) : null

  const confirmAdd = () => {
    if (!selected || !Number.isFinite(+amount) || +amount <= 0) return
    onPick(selected.isRecipe ? mealFromRecipe(selected.recipe, +amount) : mealFromFood(selected, +amount))
  }

  const saveCustom = async () => {
    if (saving) return
    setSaveError('')
    if (!cf.name.trim() || cf.kcal.trim() === '' ||
        ['kcal', 'protein', 'carbs', 'fat', 'fiber'].some(key => !Number.isFinite(+cf[key]) || +cf[key] < 0)) {
      setSaveError('Enter a name and non-negative nutrition values.')
      return
    }
    const orig = editingId ? allFoods.find(f => f.id === editingId) : null
    let micros = undefined
    if (cf.micros.trim()) {
      try { micros = JSON.parse(cf.micros); if (!micros || typeof micros !== 'object' || Array.isArray(micros)) throw new Error('invalid') }
      catch { setSaveError('Micronutrients must be a JSON object of nutrient amounts.'); return }
      if (Object.values(micros).some(value => typeof value !== 'number' || !Number.isFinite(value) || value < 0)) {
        setSaveError('Micronutrient amounts must be non-negative numbers.')
        return
      }
    }
    const food = {
      id: editingId || `custom_${crypto.randomUUID()}`,
      name: cf.name.trim(),
      cat: orig?.cat || 'Custom',
      kcal:+cf.kcal, protein:+cf.protein||0, carbs:+cf.carbs||0, fat:+cf.fat||0, fiber:+cf.fiber||0,
      unit:cf.unit, ...(orig?.perUnit ? { perUnit: orig.perUnit } : {}), ...(micros ? { micros } : {}), custom:true
    }
    setSaving(true)
    try {
      if (!await onAddCustom?.(food)) {
        setSaveError('The shared food could not be saved. Your values are still here.')
        return
      }
      setShowCustom(false); setEditingId(null); setCf({ name:'', kcal:'', protein:'', carbs:'', fat:'', fiber:'', micros:'', unit:'g' })
      selectFood(food)
    } finally { setSaving(false) }
  }

  return (
    <div style={{ position:'fixed', inset:0, background:'#000b', zIndex:600, display:'flex', alignItems:'flex-end' }} onClick={e=>!saving&&e.target===e.currentTarget&&onClose()}>

      <div role="dialog" aria-modal="true" aria-label="Food database" onKeyDown={event => { if (!saving && event.key === 'Escape') onClose() }} style={{ background:C.bg, width:'100%', maxHeight:'90vh', borderRadius:'20px 20px 0 0', display:'flex', flexDirection:'column', overflow:'hidden', border:`1px solid ${C.border}` }}>
        {/* Header */}
        <div style={{ padding:'16px 18px', borderBottom:`1px solid ${C.border}`, display:'flex', justifyContent:'space-between', alignItems:'center', flexShrink:0 }}>
          <div style={{ fontFamily:F.head, fontWeight:700, fontSize:16 }}>{showCustom ? (editingId ? 'Edit Food' : 'Add Custom Food') : 'Food Database'}</div>
          <button disabled={saving} aria-label="Close food database" onClick={onClose} style={{ background:'none', border:'none', color:C.textSub, cursor:'pointer', fontSize:24, lineHeight:1 }}>×</button>
        </div>

        {showCustom ? (
          /* ── Custom food form ── */
          <div style={{ padding:18, overflowY:'auto' }}>
            <div style={{ fontSize:12, color:C.textSub, marginBottom:14, lineHeight:1.5 }}>Add nutrition per <strong style={{color:C.accent}}>100g</strong> (or per piece/scoop). It'll be saved to your database for next time.</div>
            <div style={{ marginBottom:12 }}><label style={LBL}>Food name</label><input style={inp()} value={cf.name} placeholder="e.g. Homemade protein bar" onChange={e=>setCf(p=>({...p,name:e.target.value}))} autoFocus /></div>
            <div style={{ marginBottom:12 }}>
              <label style={LBL}>Measured in</label>
              <div style={{ display:'flex', gap:6 }}>
                {['g','ml','piece','scoop'].map(u=>(
                  <button key={u} style={{...btn(cf.unit===u,true),flex:1,fontSize:12}} onClick={()=>setCf(p=>({...p,unit:u}))}>{u}</button>
                ))}
              </div>
            </div>
            <div style={{ display:'grid', gridTemplateColumns:'1fr 1fr', gap:10, marginBottom:16 }}>
              {[{k:'kcal',l:`Calories per ${cf.unit==='g'||cf.unit==='ml'?'100'+cf.unit:cf.unit}`},{k:'protein',l:'Protein (g)'},{k:'carbs',l:'Carbs (g)'},{k:'fat',l:'Fat (g)'},{k:'fiber',l:'Fibre (g)'}].map(({k,l})=>(
                <div key={k}><label style={LBL}>{l}</label><input aria-label={l} style={inp()} type="number" inputMode="decimal" value={cf[k]} onChange={e=>setCf(p=>({...p,[k]:e.target.value}))} /></div>
              ))}
            </div>
            <div style={{ marginBottom:16 }}>
              <label style={LBL}>Micronutrients JSON (optional, per 100g/unit)</label>
              <textarea style={inp({ minHeight:72, fontFamily:F.mono, fontSize:12 })} value={cf.micros} placeholder='{"zinc_mg": 2.1, "iron_mg": 4.2, "pantothenic_acid_mg": 1.1, "biotin_ug": 10}' onChange={e=>setCf(p=>({...p,micros:e.target.value}))} />
              <div style={{fontSize:10.5,color:C.textFaint,marginTop:5,lineHeight:1.4}}>Use the nutrient IDs shown in the nutrient coach. Blank means micronutrient data is unknown.</div>
            </div>
            {saveError && <p role="alert" style={{ color: C.red }}>{saveError}</p>}
            <div style={{ display:'flex', gap:8 }}>
              <button disabled={saving} style={btn(true,true)} onClick={saveCustom}>{saving ? 'Saving…' : editingId ? 'Save Changes' : 'Save to Database'}</button>
              <button disabled={saving} style={btn(false,true)} onClick={()=>{setShowCustom(false);setEditingId(null);setSaveError('')}}>Back</button>
            </div>
            {editingId && <div style={{ fontSize:11, color:C.textFaint, marginTop:10 }}>Edits are shared with all users and override the built-in values.</div>}
          </div>
        ) : selected ? (
          /* ── Amount entry for selected food ── */
          <div style={{ padding:18, overflowY:'auto' }}>
            <button onClick={()=>setSelected(null)} style={{ background:'none', border:'none', color:C.textSub, cursor:'pointer', fontSize:13, marginBottom:14, padding:0 }}>← Back to list</button>
            <div style={{ fontFamily:F.head, fontWeight:700, fontSize:18, marginBottom:4 }}>{selected.name}</div>
            <div style={{ fontSize:12, color:C.textSub, marginBottom:18 }}>{selected.cat} · {selected.kcal} kcal / {selected.unit==='g'||selected.unit==='ml'?`100${selected.unit}`:selected.unit}{selected.perUnit?` (~${selected.perUnit}g)`:''}</div>

            <label style={LBL}>How much? ({UNIT_LABEL[selected.unit]})</label>
            <input style={inp({ fontSize:20, fontFamily:F.mono, textAlign:'center', marginBottom:8 })} type="number" inputMode="decimal" value={amount} onChange={e=>setAmount(e.target.value)} autoFocus />
            {/* quick chips */}
            <div style={{ display:'flex', gap:6, flexWrap:'wrap', marginBottom:18 }}>
              {(selected.isRecipe ? [0.5,1,1.5,2] : selected.unit==='g'||selected.unit==='ml' ? [50,100,150,200,250] : [1,2,3,4]).map(q=>(
                <button key={q} style={{...btn(+amount===q,true),fontSize:12,padding:'5px 12px'}} onClick={()=>setAmount(String(q))}>{q}{selected.unit==='g'||selected.unit==='ml'?selected.unit:''}</button>
              ))}
            </div>

            {macros && (
              <div style={{ background:'rgba(167,139,250,0.08)', border:`1px solid ${C.accent}33`, borderRadius:14, padding:16, marginBottom:16 }}>
                <div style={{ display:'flex', justifyContent:'space-between', alignItems:'baseline', marginBottom:12 }}>
                  <span style={{ fontSize:12, color:C.textSub }}>{macros.grams!=null ? `${macros.grams}g total` : `${amount} serving${+amount===1?'':'s'}`}</span>
                  <span style={{ fontFamily:F.mono, fontSize:26, fontWeight:700, color:C.accent }}>{macros.cals} <span style={{fontSize:13}}>kcal</span></span>
                </div>
                <div style={{ display:'grid', gridTemplateColumns:'repeat(4,1fr)', gap:8 }}>
                  {[['Protein',macros.protein,C.protein],['Carbs',macros.carbs,C.carbs],['Fat',macros.fat,C.fat],['Fibre',macros.fiber,C.fiber]].map(([l,v,c])=>(
                    <div key={l} style={{ textAlign:'center', background:'rgba(255,255,255,0.03)', borderRadius:10, padding:'9px 4px' }}>
                      <div style={{ fontFamily:F.mono, fontSize:15, fontWeight:700, color:c }}>{v}g</div>
                      <div style={{ fontSize:10, color:C.textSub, marginTop:2 }}>{l}</div>
                    </div>
                  ))}
                </div>
              </div>
            )}
            <button style={{...btn(true),width:'100%'}} onClick={confirmAdd}>Add to Today</button>
          </div>
        ) : (
          /* ── Food list ── */
          <>
            <div style={{ padding:'12px 18px', borderBottom:`1px solid ${C.border}`, flexShrink:0 }}>
              <input style={{ ...inp(), marginBottom:10 }} placeholder="Search foods…" value={search} onChange={e=>setSearch(e.target.value)} autoFocus />
              <div style={{ display:'flex', gap:6, overflowX:'auto', paddingBottom:2 }}>
                {cats.map(c=>(
                  <button key={c} style={{...btn(cat===c,true),whiteSpace:'nowrap',flexShrink:0,fontSize:12}} onClick={()=>setCat(c)}>{c}</button>
                ))}
              </div>
            </div>
            <div style={{ overflowY:'auto', flex:1 }}>
              {list.map(f=>(
                <div key={f.id} style={{ display:'flex', justifyContent:'space-between', alignItems:'center', width:'100%', padding:'11px 18px', borderBottom:`1px solid ${C.borderSoft}` }}
                  onMouseEnter={e=>e.currentTarget.style.background=C.surface} onMouseLeave={e=>e.currentTarget.style.background='none'}>
                  <button type="button" onClick={()=>selectFood(f)} style={{ flex:1, cursor:'pointer', background:'none', border:0, padding:0, textAlign:'left' }}>
                    <div style={{ display:'flex', alignItems:'center', fontSize:14, color:C.text }}>{f.isRecipe&&<Icon name="apple" size={12} color={C.accent} style={{marginRight:5}} />}{f.name}{f.custom&&<span style={{fontSize:10,color:C.accent,marginLeft:6}}>★</span>}</div>
                    <div style={{ fontSize:11, color:C.textSub, marginTop:2 }}>{f.cat} · {f.protein}g P · {f.fiber||0}g fibre / {f.unit==='g'||f.unit==='ml'?`100${f.unit}`:f.unit}</div>
                  </button>
                  <div style={{ display:'flex', alignItems:'center', gap:12 }}>
                    <span onClick={()=>selectFood(f)} style={{ fontFamily:F.mono, fontSize:13, color:C.accent, cursor:'pointer' }}>{f.kcal}</span>
                    {!f.isRecipe && f.canEdit !== false && <button aria-label={`Edit ${f.name}`} onClick={(e)=>editFood(f,e)} style={{ background:'none', border:'none', color:C.textFaint, cursor:'pointer', fontSize:14, padding:'4px 2px' }}
                      onMouseEnter={e=>e.currentTarget.style.color=C.accent} onMouseLeave={e=>e.currentTarget.style.color=C.textFaint}>✎</button>}
                  </div>
                </div>
              ))}
              {list.length===0 && <div style={{ textAlign:'center', padding:'40px 20px', color:C.textSub, fontSize:13 }}>No foods found</div>}
            </div>
            <div style={{ padding:'12px 18px', borderTop:`1px solid ${C.border}`, flexShrink:0 }}>
              <button style={{...btn(false,true),width:'100%',borderStyle:'dashed'}} onClick={()=>setShowCustom(true)}>+ Add Custom Food to Database</button>
            </div>
          </>
        )}
      </div>
    </div>
  )
}

/* ═══════════════════════════════════════════════════════════════
   RECIPE BUILDER — assemble a dish from DB foods, saved per-serving
═══════════════════════════════════════════════════════════════ */
export function RecipeBuilder({ recipe, customFoods = [], onSave, onClose }) {
  const [id] = useState(() => recipe?.id || `recipe_${crypto.randomUUID()}`)
  const [saving, setSaving] = useState(false)
  const [saveError, setSaveError] = useState('')
  const [name,     setName]     = useState(recipe?.name || '')
  const [servings, setServings] = useState(recipe?.servings || 1)
  const [items,    setItems]    = useState(recipe?.items || [])   // [{foodId, name, unit, amount}]
  const [search,   setSearch]   = useState('')

  const overrides  = Object.fromEntries(customFoods.map(f => [f.id, f]))
  const merged     = FOOD_DB.map(f => overrides[f.id] || f)
  const customOnly = customFoods.filter(f => !FOOD_DB.some(b => b.id === f.id))
  const allFoods   = [...merged, ...customOnly]
  const foodById   = Object.fromEntries(allFoods.map(f => [f.id, f]))

  const results = search.trim()
    ? allFoods.filter(f => f.name.toLowerCase().includes(search.toLowerCase())).slice(0, 8)
    : []

  const addItem    = f => { setItems(p => [...p, { foodId: f.id, name: f.name, unit: f.unit, amount: f.unit === 'g' || f.unit === 'ml' ? 100 : 1 }]); setSearch('') }
  const setAmount  = (i, v) => setItems(p => p.map((x, j) => j === i ? { ...x, amount: v } : x))
  const removeItem = i => setItems(p => p.filter((_, j) => j !== i))

  const itemMacros = it => {
    const f = foodById[it.foodId]
    return f && +it.amount > 0 ? computeFoodMacros(f, +it.amount) : null
  }
  const totals = items.reduce((t, it) => {
    const m = itemMacros(it); if (!m) return t
    return { cals: t.cals + m.cals, protein: t.protein + m.protein, carbs: t.carbs + m.carbs, fat: t.fat + m.fat, fiber: t.fiber + m.fiber, micros: addMicros(t.micros, m.micros) }
  }, { cals: 0, protein: 0, carbs: 0, fat: 0, fiber: 0, micros: {} })
  const sv  = Math.max(1, +servings || 1)
  const ps1 = x => Math.round(x / sv * 10) / 10
  const perServing = { cals: Math.round(totals.cals / sv), protein: ps1(totals.protein), carbs: ps1(totals.carbs), fat: ps1(totals.fat), fiber: ps1(totals.fiber), micros: Object.fromEntries(Object.entries(totals.micros).map(([k,v]) => [k, ps1(v)])) }
  const canSave = !!name.trim() && items.length > 0 && totals.cals > 0 &&
    items.every(item => foodById[item.foodId] && Number.isFinite(+item.amount) && +item.amount > 0)

  const save = async () => {
    if (saving || !canSave) return
    setSaving(true)
    setSaveError('')
    try {
      if (await onSave({ id, name: name.trim(), servings: sv, items: items.map(i => ({ ...i, amount: +i.amount })), perServing })) onClose()
      else setSaveError('The recipe could not be saved. Your edits are still here.')
    } finally { setSaving(false) }
  }

  return (
    <div style={{ position:'fixed', inset:0, background:'#000b', zIndex:600, display:'flex', alignItems:'flex-end' }} onClick={e=>!saving&&e.target===e.currentTarget&&onClose()}>
      <div role="dialog" aria-modal="true" aria-label="Recipe builder" onKeyDown={event => { if (!saving && event.key === 'Escape') onClose() }} style={{ background:C.bg, width:'100%', maxHeight:'92vh', borderRadius:'20px 20px 0 0', display:'flex', flexDirection:'column', overflow:'hidden', border:`1px solid ${C.border}` }}>
        <div style={{ padding:'16px 18px', borderBottom:`1px solid ${C.border}`, display:'flex', justifyContent:'space-between', alignItems:'center', flexShrink:0 }}>
          <div style={{ fontFamily:F.head, fontWeight:700, fontSize:16 }}>{recipe ? 'Edit Meal' : 'Build a Meal'}</div>
          <button disabled={saving} aria-label="Close recipe builder" onClick={onClose} style={{ background:'none', border:'none', color:C.textSub, cursor:'pointer', fontSize:24, lineHeight:1 }}>×</button>
        </div>
        <div style={{ padding:18, overflowY:'auto', flex:1 }}>
          <div style={{ marginBottom:14 }}><label style={LBL}>Meal name</label>
            <input style={inp()} value={name} placeholder="e.g. Dal-rice-ghee bowl" onChange={e=>setName(e.target.value)} autoFocus={!recipe} /></div>

          {/* ingredients */}
          {items.length > 0 && (
            <div style={{ display:'grid', gap:8, marginBottom:14 }}>
              {items.map((it, i) => {
                const m = itemMacros(it)
                return (
                  <div key={i} style={{ display:'flex', alignItems:'center', gap:8, background:'rgba(255,255,255,0.02)', border:`1px solid ${C.borderSoft}`, borderRadius:10, padding:'8px 10px' }}>
                    <div style={{ flex:1, minWidth:0 }}>
                      <div style={{ fontSize:13, overflow:'hidden', textOverflow:'ellipsis', whiteSpace:'nowrap' }}>{it.name}</div>
                      {m && <div style={{ fontSize:10.5, color:C.textSub, marginTop:1 }}>{m.cals} kcal · {m.protein}g P</div>}
                    </div>
                    <input style={inp({ width:72, textAlign:'center', fontFamily:F.mono, padding:'6px 8px', fontSize:13 })} type="number" inputMode="decimal" value={it.amount}
                      onChange={e=>setAmount(i, e.target.value)} />
                    <span style={{ fontSize:11, color:C.textSub, width:46 }}>{it.unit==='g'||it.unit==='ml'?it.unit:UNIT_LABEL[it.unit]||it.unit}</span>
                    <button onClick={()=>removeItem(i)} style={{ background:'none', border:'none', color:C.textSub, cursor:'pointer', fontSize:17, padding:'2px 4px', lineHeight:1 }}>×</button>
                  </div>
                )
              })}
            </div>
          )}

          {/* add ingredient */}
          <div style={{ marginBottom:14 }}>
            <label style={LBL}>Add ingredient</label>
            <input style={inp()} value={search} placeholder="Search the food database…" onChange={e=>setSearch(e.target.value)} />
            {results.length > 0 && (
              <div style={{ border:`1px solid ${C.border}`, borderRadius:12, marginTop:6, overflow:'hidden' }}>
                {results.map(f => (
                  <button type="button" key={f.id} onClick={()=>addItem(f)} style={{ display:'flex', justifyContent:'space-between', width:'100%', padding:'10px 12px', background:'none', color:C.text, border:0, borderBottom:`1px solid ${C.borderSoft}`, cursor:'pointer', textAlign:'left' }}
                    onMouseEnter={e=>e.currentTarget.style.background=C.surface} onMouseLeave={e=>e.currentTarget.style.background='none'}>
                    <span style={{ fontSize:13 }}>{f.name}{f.custom&&<span style={{fontSize:10,color:C.accent,marginLeft:5}}>★</span>}</span>
                    <span style={{ fontFamily:F.mono, fontSize:12, color:C.accent }}>{f.kcal} kcal</span>
                  </button>
                ))}
              </div>
            )}
          </div>

          <div style={{ display:'flex', alignItems:'center', gap:12, marginBottom:14 }}>
            <div><label style={LBL}>Makes (servings)</label>
              <input style={inp({ width:90, textAlign:'center', fontFamily:F.mono })} type="number" inputMode="decimal" min="1" value={servings} onChange={e=>setServings(e.target.value)} /></div>
            <div style={{ fontSize:11, color:C.textSub, lineHeight:1.5, flex:1, paddingTop:16 }}>If this batch makes 2 servings, macros below are per serving.</div>
          </div>

          {/* per-serving totals */}
          {items.length > 0 && (
            <div style={{ background:'rgba(167,139,250,0.08)', border:`1px solid ${C.accent}33`, borderRadius:14, padding:14, marginBottom:16 }}>
              <div style={{ display:'flex', justifyContent:'space-between', alignItems:'baseline', marginBottom:10 }}>
                <span style={{ fontSize:11, color:C.textSub, textTransform:'uppercase', letterSpacing:'0.08em' }}>Per serving</span>
                <span style={{ fontFamily:F.mono, fontSize:22, fontWeight:700, color:C.accent }}>{perServing.cals} <span style={{fontSize:12}}>kcal</span></span>
              </div>
              <div style={{ display:'grid', gridTemplateColumns:'repeat(4,1fr)', gap:8 }}>
                {[['Protein',perServing.protein,C.protein],['Carbs',perServing.carbs,C.carbs],['Fat',perServing.fat,C.fat],['Fibre',perServing.fiber,C.fiber]].map(([l,v,c])=>(
                  <div key={l} style={{ textAlign:'center', background:'rgba(255,255,255,0.03)', borderRadius:10, padding:'8px 4px' }}>
                    <div style={{ fontFamily:F.mono, fontSize:14, fontWeight:700, color:c }}>{v}g</div>
                    <div style={{ fontSize:10, color:C.textSub, marginTop:2 }}>{l}</div>
                  </div>
                ))}
              </div>
            </div>
          )}

          {saveError && <p role="alert" style={{ color: C.red }}>{saveError}</p>}
          <div style={{ display:'flex', gap:8 }}>
            <button disabled={saving || !canSave} style={{ ...btn(canSave), flex:1, opacity:canSave?1:0.4 }} onClick={save}>{saving ? 'Saving…' : recipe ? '✓ Save Changes' : '✓ Save Meal'}</button>
            <button disabled={saving} style={btn(false)} onClick={onClose}>Cancel</button>
          </div>
        </div>
      </div>
    </div>
  )
}
