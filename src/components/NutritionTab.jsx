import { useMemo, useState } from 'react'
import { BarChart, Bar, XAxis, YAxis, Tooltip, ResponsiveContainer, CartesianGrid, ReferenceLine } from 'recharts'
import { C, F, card, btn, LBL, TT, useIsMobile } from '../lib/theme'
import { Icon } from '../lib/icons'
import { FOOD_DB } from '../lib/foodDB'
import { getDayMicronutrients, getNutritionCoach } from '../lib/nutrientCoach'
import { NUTRIENTS } from '../lib/nutrientEngine'
import { withinCalorieTarget } from '../lib/modelInputs'
import { completeFood } from '../lib/planEngine'
import { shiftDay as addDaysStr, fmtDate } from '../lib/calendar'
import { RecipeBuilder } from './MealEditors'

export default function NutritionTab({ log, dayPlan, allLogs, setup, targetForLog, recipes = [], onSaveRecipes, customFoods = [] }) {
  const mobile = useIsMobile()
  const [builder, setBuilder] = useState(null)   // null | {recipe: r|null}
  const [profileMeal, setProfileMeal] = useState(null)
  const saveRecipe = recipe => onSaveRecipes(current => current.some(item => item?.id === recipe.id)
    ? current.map(item => item?.id === recipe.id ? recipe : item) : [...current, recipe])
  const delRecipe = id => { if (confirm('Delete this saved meal?')) onSaveRecipes(current => current.filter(item => item?.id !== id)) }
  const sum = fn => Math.round((log.meals||[]).reduce((s,m)=>s+(fn(m)||0),0)*10)/10
  const todayCals=Math.round(sum(m=>+m.cals)),todayP=sum(m=>+m.protein),todayC=sum(m=>+m.carbs),todayF=sum(m=>+m.fat),todayFib=sum(m=>+m.fiber)
  const macros = { calTarget: dayPlan.eatTarget, proteinG: dayPlan.proteinG, carbG: dayPlan.carbG, fatG: dayPlan.fatG, fiberG: dayPlan.fiberG }
  const nutritionFoods = useMemo(() => {
    const map = Object.fromEntries(FOOD_DB.map(f => [f.id, f]))
    customFoods.forEach(f => { map[f.id] = f })
    return Object.values(map)
  }, [customFoods])
  const dayNutrition = useMemo(() => getDayMicronutrients(log, { foods:nutritionFoods, recipes, setup }), [log, nutritionFoods, recipes, setup])
  const nutrientCoach = useMemo(() => getNutritionCoach(dayNutrition, nutritionFoods, { remainingCalories:Math.max(0, macros.calTarget - todayCals), remainingFat:Math.max(0, macros.fatG - todayF) }), [dayNutrition, nutritionFoods, macros.calTarget, macros.fatG, todayCals, todayF])
  // Trust logged totals; empty dates do not become zero-calorie days.
  const cut7=addDaysStr(log.date,-6), cut14=addDaysStr(log.date,-13)
  const r7=allLogs.filter(l=>l.date>=cut7&&completeFood(l))
  const avg7=fn=>r7.length?Math.round(r7.reduce((s,l)=>s+fn(l),0)/r7.length):0
  const avgCals=avg7(l=>(l.meals||[]).reduce((s,m)=>s+(+m.cals||0),0))
  const avgProt=avg7(l=>(l.meals||[]).reduce((s,m)=>s+(+m.protein||0),0))
  const calHistory=allLogs.filter(l=>l.date>=cut14&&completeFood(l)).map(l=>({date:fmtDate(l.date),cals:(l.meals||[]).reduce((s,m)=>s+(+m.cals||0),0)}))
  // Use the same calorie window as the heatmap, coach and day calendar.
  const adherence=(()=>{
    const days=allLogs.filter(l=>l.date>=cut14&&completeFood(l))
    if(days.length<3)return null
    const targetFor=l=>targetForLog(l.date).calories
    const hit=days.filter(l=>withinCalorieTarget((l.meals||[]).reduce((s,m)=>s+(+m.cals||0),0),targetFor(l))).length
    return {pct:Math.round(hit/days.length*100),hit,total:days.length}
  })()
  return (
    <div style={{padding:mobile?12:20,maxWidth:980,margin:'0 auto',display:'grid',gap:mobile?10:16}}>
      <div style={{display:'grid',gridTemplateColumns:mobile?'repeat(2,1fr)':'repeat(4,1fr)',gap:12}}>
        {[{label:'Today · kcal',val:todayCals,unit:'',color:C.accent},{label:'Target · kcal',val:macros.calTarget,unit:'',color:C.text},{label:'7-day avg · kcal',val:r7.length?avgCals:'—',unit:'',color:C.blue},{label:'7-day protein',val:r7.length?avgProt:'—',unit:'g',color:C.protein}].map(({label,val,unit,color})=>(
          <div key={label} style={card({textAlign:'center'})}><div style={{fontFamily:F.mono,fontSize:26,fontWeight:700,color,lineHeight:1}}>{val}<span style={{fontSize:13}}>{unit}</span></div><div style={{fontSize:11,color:C.textSub,marginTop:7,textTransform:'uppercase',letterSpacing:'0.07em'}}>{label}</div></div>
        ))}
      </div>
      {adherence!=null && (()=>{const c=adherence.pct>=80?C.teal:adherence.pct>=60?C.gold:C.red;return(
        <div style={card({padding:'16px 18px'})}>
          <div style={{display:'flex',justifyContent:'space-between',alignItems:'baseline',marginBottom:11}}>
            <span style={{...LBL,marginBottom:0}}>14-day adherence</span>
            <span style={{fontFamily:F.mono,fontSize:22,fontWeight:700,color:c}}>{adherence.pct}%</span>
          </div>
          <div style={{height:7,background:C.borderSoft,borderRadius:4,overflow:'hidden'}}><div style={{height:'100%',width:`${adherence.pct}%`,background:c,borderRadius:4}} /></div>
          <div style={{fontSize:12,color:C.textSub,marginTop:9,lineHeight:1.4}}>{adherence.hit} of {adherence.total} logged days within the target range.{adherence.pct>=80?' Strong consistency.':''}</div>
        </div>
      )})()}
      <details style={card()}>
        <summary style={{fontFamily:F.head,fontWeight:700,fontSize:15,cursor:'pointer'}}>Micronutrients</summary>
        <div style={{marginTop:14}}>
        <div style={{display:'flex',justifyContent:'space-between',alignItems:'center',marginBottom:5}}>
          <span style={{fontSize:13,color:C.textSub}}>Food-log coverage</span>
          <span style={{fontFamily:F.mono,fontSize:11,color:C.textSub}}>{dayNutrition.mealsWithData}/{dayNutrition.totalMeals} meals mapped</span>
        </div>
        <div style={{fontSize:12,color:C.textSub,lineHeight:1.45,marginBottom:14}}>Logged-food coverage only. This is an intake estimate, not a deficiency diagnosis.</div>
        <div style={{display:'grid',gridTemplateColumns:mobile?'1fr':'repeat(2,1fr)',gap:'10px 18px'}}>
          {dayNutrition.comparison.map(n=>{
            const color=n.status==='very_low'?C.red:n.status==='low'?C.orange:n.status==='high'?C.darkGreen:n.status==='adequate'?C.green:C.textSub
            return <div key={n.id}>
              <div style={{display:'flex',justifyContent:'space-between',fontSize:11.5,marginBottom:5}}><span style={{color:C.textSub}}>{n.label}</span><span style={{fontFamily:F.mono,color}}>{n.consumed == null ? '—' : `${n.consumed} ${n.unit}`}<span style={{color:C.textFaint}}> / {n.target == null ? '—' : `${n.target} ${n.unit}`} · {n.percentage == null ? '—' : `${n.percentage}%`}</span></span></div>
              <div style={{height:5,background:C.borderSoft,borderRadius:3,overflow:'hidden'}}><div style={{height:'100%',width:`${Math.min(n.percentage||0,100)}%`,background:color,borderRadius:3}} /></div>
            </div>
          })}
        </div>
        {!dayNutrition.comparison.some(n=>n.status!=='unknown') && <div style={{fontSize:12,color:C.textSub}}>All nutrient values are currently unknown. Add a mapped food profile to start tracking them.</div>}
      </div>
      {nutrientCoach.length>0 && <div style={{borderTop:`1px solid ${C.borderSoft}`,marginTop:16,paddingTop:16}}>
        <div style={{fontFamily:F.head,fontWeight:700,fontSize:15,marginBottom:5}}>Improve today</div>
        <div style={{fontSize:12,color:C.textSub,lineHeight:1.45,marginBottom:12}}>These are food-log gaps. Choose an option that fits your remaining calories and macros.</div>
        <div style={{display:'grid',gap:8}}>{nutrientCoach.map(g=><details key={g.id} style={{background:'rgba(255,255,255,0.02)',borderRadius:11,overflow:'hidden'}}>
          <summary style={{display:'flex',justifyContent:'space-between',alignItems:'center',gap:10,padding:'11px 12px',fontSize:12.5,cursor:'pointer',listStylePosition:'inside'}}><strong style={{color:C.orange}}>{g.label}</strong><span style={{fontFamily:F.mono,color:C.textSub}}>{g.percentage}% of target</span></summary>
          <div style={{display:'flex',gap:7,flexWrap:'wrap'}}>{g.suggestions.slice(0,3).map(s=><span key={s.food.id} style={{fontSize:11,color:C.textSub,border:`1px solid ${C.borderSoft}`,borderRadius:8,padding:'5px 8px'}}>{s.food.name} · {s.serving}{s.food.unit} / +{s.nutrition.micros[g.id].toFixed(1)} {g.unit}</span>)}</div>
        </details>)}</div>
      </div>}
      <div style={{borderTop:`1px solid ${C.borderSoft}`,marginTop:16,paddingTop:16}}>
        <div style={{display:'flex',justifyContent:'space-between',alignItems:'center',marginBottom:5}}>
          <div style={{fontFamily:F.head,fontWeight:700,fontSize:15}}>Food micronutrient profiles</div>
          <span style={{fontFamily:F.mono,fontSize:11,color:C.textSub}}>{dayNutrition.mealsWithData} mapped</span>
        </div>
        <div style={{fontSize:12,color:C.textSub,lineHeight:1.45,marginBottom:12}}>Complete tracked-food profiles, scaled to the quantity you logged today.</div>
        {dayNutrition.meals.length ? <div style={{display:'grid',gap:8}}>{dayNutrition.meals.map((meal,i)=>{
          const open = profileMeal === i
          return <div key={`${meal.name}-${i}`} style={{border:`1px solid ${open?C.accent:C.borderSoft}`,borderRadius:11,overflow:'hidden'}}>
            <button onClick={()=>setProfileMeal(open?null:i)} style={{display:'flex',justifyContent:'space-between',alignItems:'center',gap:10,width:'100%',padding:'11px 12px',background:'rgba(255,255,255,0.02)',border:'none',color:C.text,fontFamily:F.body,cursor:'pointer',textAlign:'left'}}>
              <span style={{fontSize:12.5,overflow:'hidden',textOverflow:'ellipsis',whiteSpace:'nowrap'}}>{meal.name}</span>
              <span style={{fontFamily:F.mono,fontSize:11,color:meal.micros?C.teal:C.textFaint,flexShrink:0}}>{meal.micros?'View profile':'Not mapped'} {open?'−':'+'}</span>
            </button>
            {open && <div style={{padding:'10px 12px',borderTop:`1px solid ${C.borderSoft}`}}>
              {meal.micros ? <div style={{display:'grid',gridTemplateColumns:mobile?'1fr 1fr':'repeat(3,1fr)',gap:6}}>{NUTRIENTS.map(n=><div key={n.id} style={{display:'flex',justifyContent:'space-between',gap:6,background:'rgba(255,255,255,0.02)',borderRadius:7,padding:'6px 7px',fontSize:10.5}}><span style={{color:C.textSub}}>{n.label}</span><span style={{fontFamily:F.mono,color:C.text}}>{meal.micros[n.id] != null ? `${meal.micros[n.id]} ${n.unit}` : '—'}</span></div>)}</div> : <div style={{fontSize:12,color:C.textSub}}>This was entered manually or uses a food without a micronutrient profile. Edit it using the food database to track its full profile.</div>}
            </div>}
          </div>
        })}</div> : <div style={{fontSize:12,color:C.textSub}}>No foods tracked today.</div>}
      </div>
      </details>
      <div style={{display:'grid',gridTemplateColumns:mobile?'1fr':'1fr 2fr',gap:16}}>
        <div style={card()}>
          <div style={{fontFamily:F.head,fontWeight:700,fontSize:15,marginBottom:18}}>Today's Macros</div>
          {[{name:'Protein',g:todayP,target:macros.proteinG,color:C.protein},{name:'Carbs',g:todayC,target:macros.carbG,color:C.carbs},{name:'Fat',g:todayF,target:macros.fatG,color:C.fat},{name:'Fibre',g:todayFib,target:macros.fiberG,color:C.fiber}].map(m=>(
            <div key={m.name} style={{marginBottom:18}}>
              <div style={{display:'flex',justifyContent:'space-between',marginBottom:7,fontSize:13}}><span style={{color:C.textSub}}>{m.name}</span><span style={{fontFamily:F.mono,color:m.color}}>{m.g}g <span style={{color:C.textSub,fontSize:11}}>/ {m.target}g</span></span></div>
              <div style={{height:4,background:C.border,borderRadius:2}}><div style={{height:'100%',width:`${Math.min((m.g/m.target)*100,100)}%`,background:m.color,borderRadius:2}} /></div>
            </div>
          ))}
        </div>
        <div style={card()}>
          <div style={{fontFamily:F.head,fontWeight:700,fontSize:15,marginBottom:18}}>14-Day Calorie History</div>
          {calHistory.length>1?(
            <ResponsiveContainer width="100%" height={200}>
              <BarChart data={calHistory} margin={{top:5,right:5,bottom:5,left:-20}}>
                <CartesianGrid strokeDasharray="3 3" stroke={C.border} vertical={false}/>
                <XAxis dataKey="date" tick={{fill:C.textSub,fontSize:10}} tickLine={false} axisLine={false}/>
                <YAxis tick={{fill:C.textSub,fontSize:10}} tickLine={false} axisLine={false}/>
                <Tooltip {...TT}/><ReferenceLine y={macros.calTarget} stroke={C.accent} strokeDasharray="4 4"/>
                <Bar dataKey="cals" fill={C.accent} opacity={0.85} radius={[3,3,0,0]} name="Calories"/>
              </BarChart>
            </ResponsiveContainer>
          ):<div style={{padding:'60px 0',textAlign:'center',color:C.textSub}}>Log meals for a few days to see history</div>}
        </div>
      </div>

      {/* ── Saved meals / recipe manager ── */}
      <div style={card()}>
        <div style={{display:'flex',justifyContent:'space-between',alignItems:'center',marginBottom:6}}>
          <div style={{display:'inline-flex',alignItems:'center',gap:8,fontFamily:F.head,fontWeight:700,fontSize:15}}><Icon name="apple" size={17} color={C.accent} /> My Meals</div>
          <button style={btn(true,true)} onClick={()=>setBuilder({recipe:null})}>+ Build a Meal</button>
        </div>
        <div style={{fontSize:12,color:C.textSub,marginBottom:recipes.length?14:0,lineHeight:1.5}}>
          Pre-build the dishes you eat often. They show up under <strong style={{color:C.accent}}>My Meals</strong> in the food picker — one tap to log, editable by servings.
        </div>
        {recipes.length>0&&(
          <div style={{display:'grid',gap:8}}>
            {recipes.map(r=>(
              <div key={r.id} style={{display:'flex',alignItems:'center',gap:8,background:'rgba(255,255,255,0.02)',border:`1px solid ${C.borderSoft}`,borderRadius:11,padding:'10px 13px'}}>
                <div style={{flex:1,minWidth:0}}>
                  <div style={{fontSize:13.5,overflow:'hidden',textOverflow:'ellipsis',whiteSpace:'nowrap'}}>{r.name}</div>
                  <div style={{fontSize:11,color:C.textSub,marginTop:2}}><span style={{color:C.accent,fontFamily:F.mono}}>{r.perServing.cals} kcal</span> · {r.perServing.protein}g P / serving · {r.items.length} ingredient{r.items.length!==1?'s':''}</div>
                </div>
                <button aria-label={`Edit ${r.name}`} onClick={()=>setBuilder({recipe:r})} style={{background:'none',border:'none',color:C.textSub,cursor:'pointer',fontSize:14,padding:'3px 5px'}}
                  onMouseEnter={e=>e.currentTarget.style.color=C.accent} onMouseLeave={e=>e.currentTarget.style.color=C.textSub}>✎</button>
                <button aria-label={`Delete ${r.name}`} onClick={()=>delRecipe(r.id)} style={{background:'none',border:'none',color:C.textSub,cursor:'pointer',fontSize:17,padding:'3px 5px'}}
                  onMouseEnter={e=>e.currentTarget.style.color=C.red} onMouseLeave={e=>e.currentTarget.style.color=C.textSub}>×</button>
              </div>
            ))}
          </div>
        )}
      </div>
      {builder && <RecipeBuilder recipe={builder.recipe} customFoods={customFoods} onSave={saveRecipe} onClose={()=>setBuilder(null)}/>}

    </div>
  )
}
