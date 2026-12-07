import { completeFood, hasSteps, validDate } from './modelInputs.js'
import { daySpan as _daySpan, shiftDay as _shiftDate } from './calendar.js'

const MIN_CALS    = 1200          // product guardrail, not a universal physiological floor
const SAFE_RATE   = 0.0075        // conservative product ceiling (%BW/week)
const IDEAL_RATE  = 0.0050        // moderate planning rate (%BW/week)
const REFEED_FLAT_RATE_KG = 0.15   // absolute plateau band; water noise is not proportional to body size
const PROTEIN_CONFIG = Object.freeze({ factor: 2.0, min: 110, max: 220 })
const EWMA_CONFIG = Object.freeze({ defaultAlpha: 0.10, acceleratedAlpha: 0.22, deviationThreshold: 1.25, consecutiveDays: 3, minResidualSamples: 5 })
const ENERGY_DENSITY_CONFIG = Object.freeze({ fat: 9400, lean: 1800, defaultFatFraction: 0.85 })
const DEFAULT_MAX_STEP_BUDGET = 14000
// How many days of data before Cut IQ starts JUDGING (projection, pace,
// live TDEE). Shorter = faster feedback but noisier (water/glycogen).
// Single source so every Cut IQ surface stays in sync.
export const LEARN_DAYS = 14

const clamp = (value, min, max) => Math.min(max, Math.max(min, value))

export function proteinTargetForWeight(weightKg, {
  factor = PROTEIN_CONFIG.factor,
  min = PROTEIN_CONFIG.min,
  max = PROTEIN_CONFIG.max,
} = {}) {
  const weight = Number(weightKg)
  const safeFactor = clamp(Number(factor) || PROTEIN_CONFIG.factor, 1.8, 2.2)
  if (!Number.isFinite(weight) || weight <= 0) return min
  return clamp(Math.round(weight * safeFactor), min, max)
}

export function compositeEnergyDensity(fatFraction = ENERGY_DENSITY_CONFIG.defaultFatFraction) {
  const f = clamp(Number.isFinite(+fatFraction) ? +fatFraction : ENERGY_DENSITY_CONFIG.defaultFatFraction, 0, 1)
  // A kg lost is a mixture of fat (~9,400 kcal/kg) and lean tissue (~1,800 kcal/kg).
  // Weighting those densities by the modeled fat fraction replaces the old fixed 7,700 assumption.
  return f * ENERGY_DENSITY_CONFIG.fat + (1 - f) * ENERGY_DENSITY_CONFIG.lean
}

/* ───────────────────────────────────────────────────────────────
   1. TREND WEIGHT  (adaptive Exponentially Weighted Moving Average)
   alpha 0.10 smooths normal water noise. After three consecutive calendar
   days of unusually directional residuals, alpha temporarily rises to 0.22
   so a genuine rapid change is not hidden behind filter lag.
─────────────────────────────────────────────────────────────── */
export function trendWeight(logs, alpha = EWMA_CONFIG.defaultAlpha) {
  const weighed = logs
    .filter(l => l.weight != null && l.weight !== '' && Number.isFinite(+l.weight) && +l.weight >= 35 && +l.weight <= 350)
    .map(l => ({ ...l, weight:+l.weight }))
    .sort((a, b) => a.date.localeCompare(b.date))
  if (!weighed.length) return []
  let ewma = weighed[0].weight
  const residuals = []
  let directionalRun = 0
  let previousDirection = 0
  return weighed.map((l, index) => {
    if (index === 0) return { date: l.date, raw: l.weight, trend: Math.round(ewma * 100) / 100, alpha: 0 }

    const residual = l.weight - ewma
    const historical = residuals.slice()
    const mean = historical.length ? historical.reduce((sum, x) => sum + x, 0) / historical.length : 0
    const variance = historical.length ? historical.reduce((sum, x) => sum + (x - mean) ** 2, 0) / historical.length : 0
    const noiseSD = Math.sqrt(variance)
    const direction = Math.sign(residual)
    const isConsecutiveDay = _daySpan(weighed[index - 1].date, l.date) === 1
    const exceedsNoise = historical.length >= EWMA_CONFIG.minResidualSamples && Math.abs(residual - mean) > EWMA_CONFIG.deviationThreshold * noiseSD

    if (!isConsecutiveDay || direction === 0 || direction !== previousDirection || !exceedsNoise) directionalRun = 0
    directionalRun = exceedsNoise && isConsecutiveDay && direction === previousDirection ? directionalRun + 1 : (exceedsNoise && isConsecutiveDay ? 1 : directionalRun)
    previousDirection = direction

    const adaptiveAlpha = directionalRun >= EWMA_CONFIG.consecutiveDays ? EWMA_CONFIG.acceleratedAlpha : alpha
    ewma = adaptiveAlpha * l.weight + (1 - adaptiveAlpha) * ewma
    residuals.push(residual)
    return { date: l.date, raw: l.weight, trend: Math.round(ewma * 100) / 100, alpha: adaptiveAlpha }
  })
}

/* Latest smoothed trend weight (or null) */
export function currentTrendWeight(logs) {
  const t = trendWeight(logs)
  return t.length ? t[t.length - 1].trend : null
}

// Inspect the same evidence used by the estimator so a held adjustment has
// an actionable explanation, instead of blaming a missing confirmation.
export function analyzeTDEE(logs, {windowDays=28,fatFraction=ENERGY_DENSITY_CONFIG.defaultFatFraction,activityForLog=()=>0,asOfDate=null}={}) {
  const unavailable = (reason, details = {}) => ({ estimate: null, reason, ...details });
  const sorted=[...new Map((Array.isArray(logs)?logs:[]).filter(l=>validDate(l?.date)).map(l=>[l.date,l])).values()].sort((a,b)=>a.date.localeCompare(b.date));
  if(!sorted.length)return unavailable('No recent logs are available for calibration.');
  const end=validDate(asOfDate)?asOfDate:sorted.at(-1).date;
  const window=sorted.filter(l=>l.date>=_shiftDate(end,-(windowDays-1)) && l.date<=end);
  let weighed=window.filter(l=>l.weight!=null&&l.weight!==''&&Number.isFinite(+l.weight)&&+l.weight>=35&&+l.weight<=350);
  if(weighed.length<8)return unavailable(`Calibration needs at least 8 recent weigh-ins; ${weighed.length} are available.`);
  const median=values=>{const a=[...values].sort((a,b)=>a-b);return a.length%2?a[(a.length-1)/2]:(a[a.length/2-1]+a[a.length/2])/2};
  const origin=weighed[0].date;
  const points=weighed.map(l=>({x:_daySpan(origin,l.date),y:+l.weight,log:l}));
  const slopes=[];
  for(let i=0;i<points.length;i++)for(let j=i+1;j<points.length;j++)if(points[j].x-points[i].x>=7)slopes.push((points[j].y-points[i].y)/(points[j].x-points[i].x));
  if(!slopes.length)return unavailable('Recent weigh-ins do not yet span enough calendar days.');
  const robustSlope=median(slopes);
  const intercept=median(points.map(p=>p.y-robustSlope*p.x));
  const residuals=points.map(p=>p.y-(intercept+robustSlope*p.x));
  const residualCenter=median(residuals);
  const mad=median(residuals.map(r=>Math.abs(r-residualCenter)));
  const filtered=points.filter((p,i)=>Math.abs(residuals[i]-residualCenter)<=Math.max(.75,3*1.4826*mad));
  if(filtered.length<8||filtered.length<points.length*.75)return unavailable('Too many unusual weigh-ins to estimate maintenance reliably.');
  weighed=filtered.map(p=>p.log);
  const first=weighed[0].date,last=weighed.at(-1).date,spanDays=_daySpan(first,last);
  if(spanDays + 1 < LEARN_DAYS)return unavailable(`The available weigh-ins span ${spanDays + 1} calendar days. Calibration needs weights across ${LEARN_DAYS} calendar days.`);
  if(_daySpan(last,end)>3)return unavailable('The last weigh-in is over 3 days old. Add a recent morning weight.');
  const mx=filtered.reduce((s,p)=>s+p.x,0)/filtered.length,my=filtered.reduce((s,p)=>s+p.y,0)/filtered.length;
  const slope=filtered.reduce((s,p)=>s+(p.x-mx)*(p.y-my),0)/filtered.reduce((s,p)=>s+(p.x-mx)**2,0);
  if(Math.abs(slope*7)>my*.015)return unavailable('Recent scale changes are too rapid for a reliable maintenance estimate.');
  const byDate=new Map(window.map(l=>[l.date,l]));
  const weights = new Map(weighed.map(l => [l.date, +l.weight]));
  const density = compositeEnergyDensity(fatFraction);
  const missingFoodDates = [], missingStepsDates = [], segments = [];
  let segment = [], intake = 0, net = 0;
  for (let i = 0; i <= spanDays; i++) {
    const date = _shiftDate(first, i);
    // This morning's weight precedes this day's meals and activity.
    if (weights.has(date)) segment.push({ day:i, weight:weights.get(date), intake, net });
    if (i === spanDays) break;
    const log = byDate.get(date);
    const foodKnown = completeFood(log);
    const credit = hasSteps(log) ? activityForLog(log) : NaN;
    if (!foodKnown) missingFoodDates.push(date);
    if (!Number.isFinite(credit)) missingStepsDates.push(date);
    if (!foodKnown || !Number.isFinite(credit)) {
      if (segment.length >= 2) segments.push(segment);
      segment = [];
      intake = 0;
      net = 0;
      continue;
    }
    const calories = log.meals.reduce((sum, m) => sum + Number(m.cals), 0);
    intake += calories;
    net += calories - credit;
  }
  if (segment.length >= 2) segments.push(segment);
  const missing = { missingFoodDates, missingStepsDates };
  let days = 0, countedIntake = 0, countedNet = 0, xx = 0, xy = 0;
  const centered = [];
  for (const group of segments) {
    const a = group[0], b = group.at(-1);
    days += b.day - a.day;
    countedIntake += b.intake - a.intake;
    countedNet += b.net - a.net;
    // Each uninterrupted stretch has its own intercept. Its slope estimates
    // baseline expenditure in kcal/day from the very same elapsed days.
    const xs = group.map(p => p.day - a.day);
    const ys = group.map(p => p.net - a.net - density * (p.weight - a.weight));
    const mean = values => values.reduce((sum, v) => sum + v, 0) / values.length;
    const meanX = mean(xs), meanY = mean(ys);
    for (const [i, x] of xs.entries()) {
      const dx = x - meanX, dy = ys[i] - meanY;
      xx += dx * dx;
      xy += dx * dy;
      centered.push({ dx, dy });
    }
  }
  const coverage = days / spanDays;
  const lastUsed = segments.at(-1)?.at(-1);
  // Fourteen logged dates have thirteen morning-to-morning intervals.
  if (coverage < .75 || centered.length < 8 || !lastUsed ||
      _daySpan(_shiftDate(first, lastUsed.day), end) > 3 || xx <= 0) {
    const gaps = [missingFoodDates.length && 'food', missingStepsDates.length && 'steps'].filter(Boolean).join(' and ');
    return unavailable(`Too few recent matched days for calibration${gaps ? ' (missing ' + gaps + ')' : ''}. Keep logging food, steps and morning weights.`, missing);
  }
  const avgIntake = countedIntake / days, tdee = xy / xx;
  if (avgIntake < 1000) return unavailable('Average logged intake is below the calibration range. Review the food entries before changing the estimate.', missing);
  const errorKg = Math.sqrt(centered.reduce((sum, p) => sum + ((p.dy - tdee * p.dx) / density) ** 2, 0) / centered.length);
  if (errorKg > Math.max(.35, my * .008)) return unavailable('Recent weights are too noisy to recalibrate. Keep logging while the trend settles.', missing);
  return { estimate:{ tdee:Math.round(tdee), avgIntake:Math.round(avgIntake), normalizedIntake:Math.round(countedNet / days),
    weeklyRateKg:Math.round(slope * 700) / 100, spanDays, dataPoints:days, coverage, density:Math.round(density),
    firstDate:_shiftDate(first, segments[0][0].day), lastDate:_shiftDate(first, lastUsed.day), discardedWeights:points.length-filtered.length }, reason:null, ...missing };
}

export function estimateTDEE(logs, options) {
  return analyzeTDEE(logs, options).estimate;
}

/* Composition remains a rough advisory estimate, separate from energy learning. */
export function fatFraction(strengthSignal, weekIntoCut) {
  // Week 1-2: heavy water/glycogen flux — composition meaningless
  if (weekIntoCut < 2) return null
  switch (strengthSignal) {
    case 'up':          return 0.95   // gaining strength while losing = almost all fat
    case 'same':        return 0.90   // textbook muscle-sparing cut
    case 'slight_down': return 0.78   // minor muscle leak — acceptable
    case 'down':        return 0.60   // burning real muscle — too aggressive
    default:            return 0.85   // no signal → evidence-based default
  }
}

export function evaluateMuscleRisk({ strengthReports = [], e1rmTrend = [] } = {}) {
  const reports = [...new Map(strengthReports
    .filter(r => r?.signal && r?.weekKey != null)
    .map(r => [String(r.weekKey), r])).values()]
    .sort((a,b) => Number(a.weekKey)-Number(b.weekKey) || String(a.weekKey).localeCompare(String(b.weekKey)))
  const lastTwo = reports.slice(-2)
  const consecutiveDown = lastTwo.length === 2 && lastTwo.every(r => r.signal === 'down') &&
    Number(lastTwo[1].weekKey) - Number(lastTwo[0].weekKey) === 1

  const valid = e1rmTrend.filter(x => Number.isFinite(+x?.baseline) && Number.isFinite(+x?.current) && +x.baseline > 0)
  const objectiveDrop = valid.some(x => x.confirmedDrop ?? ((+x.current / +x.baseline) <= 0.97))
  const confirmed = consecutiveDown || objectiveDrop
  return {
    confirmed,
    watch: !confirmed && (reports.at(-1)?.signal === 'down' || objectiveDrop),
    reason: consecutiveDown ? 'two_consecutive_down_reports' : objectiveDrop ? 'objective_e1rm_drop' : null,
  }
}

const PRIMARY_COMPOUNDS = new Set(['squat', 'front_squat', 'bench_press', 'deadlift', 'rdl', 'ohp', 'pull_up'])
const _e1rm = (weight, reps) => reps === 1 ? weight : weight * (1 + reps / 30)

export function objectiveE1rmTrend(workouts = [], asOfDate = null, weighIns = []) {
  const dated = (Array.isArray(workouts) ? workouts : []).filter(w => validDate(w?.date) && (!asOfDate || w.date <= asOfDate)).sort((a,b)=>a.date.localeCompare(b.date))
  if (!dated.length) return []
  const end = asOfDate || dated.at(-1).date
  const endDate = new Date(end + 'T12:00:00')
  const shift = days => { const d = new Date(endDate); d.setDate(d.getDate() + days); return `${d.getFullYear()}-${String(d.getMonth()+1).padStart(2,'0')}-${String(d.getDate()).padStart(2,'0')}` }
  const recentStart = shift(-13)
  const priorStart = shift(-27)
  const byLift = {}
  for (const workout of dated) {
    const window = workout.date >= recentStart ? 'current' : workout.date >= priorStart ? 'baseline' : null
    if (!window) continue
    for (const exercise of Array.isArray(workout.exercises) ? workout.exercises : []) {
      if (!PRIMARY_COMPOUNDS.has(exercise?.exerciseId)) continue
      const pullUp = exercise.exerciseId === 'pull_up'
      const bodyWeight = pullUp ? weighIns.filter(l => l.date <= workout.date && l.date >= _shiftDate(workout.date,-6) && +l.weight >= 35 && +l.weight <= 350).at(-1)?.weight : 0
      if (pullUp && !bodyWeight) continue
      const best = new Map()
      for (const s of Array.isArray(exercise.sets) ? exercise.sets : []) {
        if (!s) continue
        const reps = +s.reps, load = Number(s.weight || 0) + Number(bodyWeight)
        if (s.done === false || load <= 0 || !Number.isFinite(load) || !Number.isInteger(reps) || reps < 1 || reps > 12) continue
        const key = [exercise.exerciseId, reps, s.rir ?? ''].join(':')
        best.set(key, Math.max(best.get(key) || 0, _e1rm(load, reps)))
      }
      for (const [key, top] of best) {
        byLift[key] ||= { baseline:new Map(), current:new Map() }
        const sessions = byLift[key][window]
        sessions.set(workout.date, Math.max(sessions.get(workout.date) || 0, top))
      }
    }
  }
  return Object.entries(byLift)
    .filter(([, value]) => value.baseline.size && value.current.size >= 2)
    .map(([key, value]) => {
      const mean = sessions => [...sessions.values()].reduce((s, x) => s + x, 0) / sessions.size
      const baseline = mean(value.baseline)
      return { exerciseId:key.split(':')[0], baseline, current:mean(value.current),
        confirmedDrop:[...value.current.values()].filter(load => load <= baseline * .97).length >= 2 }
    })
}

/* Estimate current fat mass & BF% from an anchor + modelled fat loss.
   anchor = { date, weight, bf }  (your honest visual/Realme re-anchor)
   Re-anchors completely reset the model from that point. */
export function inferBodyComp({ logs, anchor, strengthSignal, startDate }) {
  const modelStart = anchor?.date || startDate
  if (!validDate(modelStart) || !anchor || !Number.isFinite(+anchor.weight) || +anchor.weight < 35 || +anchor.weight > 350 || anchor.bf == null || !Number.isFinite(+anchor.bf) || +anchor.bf < 3 || +anchor.bf > 65) return null
  // Seed a fresh trend with the trusted anchor. Older readings and a different
  // same-day scale reading cannot dilute the percentage the user just saved.
  const trend = trendWeight([
    { date: modelStart, weight: +anchor.weight },
    ...logs.filter(log => validDate(log?.date) && log.date > modelStart),
  ])
  const trendNow = trend[trend.length - 1].trend
  const massLost = +anchor.weight - trendNow        // kg lost since anchor (positive)
  // A re-anchor starts a new composition model. Use the latest observed
  // weigh-in as the model's as-of date so opening the app later cannot change
  // the result without new evidence.
  const modelEnd = trend[trend.length - 1].date
  const weeksIn = modelStart && modelEnd
    ? Math.max(0, _daySpan(modelStart, modelEnd) / 7)
    : 0
  const ff       = fatFraction(strengthSignal, weeksIn) ?? 0.85

  const anchorFatMass = anchor.weight * (anchor.bf / 100)
  const fatLost       = Math.max(0, massLost) * ff
  const leanLost      = Math.max(0, massLost) * (1 - ff)
  const newFatMass    = Math.max(0, anchorFatMass - fatLost)
  const newBF         = trendNow > 0 ? (newFatMass / trendNow) * 100 : anchor.bf
  const leanMass      = Math.max(0, trendNow - newFatMass)

  return {
    bf: Math.round(newBF * 10) / 10,
    fatMass: Math.round(newFatMass * 10) / 10,
    fatLost: Math.round(fatLost * 100) / 100,
    leanLost: Math.round(leanLost * 100) / 100,
    leanMass: Math.round(leanMass * 10) / 10,
    massLost: Math.round(massLost * 100) / 100,
    fatFractionUsed: ff,
  }
}

// Optional guidance requires a recent trend and evidence of logged adherence.
export function suggestRefeed({ logs, weeksIntoCut, maintenance, targetCalories = null, currentWeight = null, proteinFactor = PROTEIN_CONFIG.factor, movementAdherence = null, asOfDate = null }) {
  const trend = trendWeight(asOfDate ? logs.filter(log => log.date < asOfDate) : logs)
  if (trend.length < 10) return null

  // rate over the trailing ~14 days
  const last = trend[trend.length - 1]
  if (asOfDate && _daySpan(last.date, asOfDate) > 3) return null
  const cutoffDate = _shiftDate(last.date, -14)
  const past = trend.filter(t => t.date <= cutoffDate)
  if (!past.length) return null
  const ref = past[past.length - 1]
  const days = _daySpan(ref.date, last.date)
  if (days < 10) return null
  const rate = (last.trend - ref.trend) / days * 7   // kg/week

  // A flat scale trend is not a genuine plateau when intake is consistently
  // above plan, and sparse food logs cannot establish adherence. Refeed only
  // when at least 10 of the trailing 15 calendar days have intake data and
  // the logged average is reasonably close to the plan.
  const adherenceWindow = logs.filter(l => l.date >= cutoffDate && l.date <= last.date && completeFood(l))
  const calendarDays = Math.max(1, _daySpan(cutoffDate, last.date) + 1)
  const mealCoverage = adherenceWindow.length / calendarDays
  if (!adherenceWindow.length) return null
  const fallbackTarget = Math.max(MIN_CALS, maintenance - 600)
  const avgTarget = adherenceWindow.reduce((sum, l) => sum + Number(l.planSnapshot?.eatTarget ?? targetCalories ?? fallbackTarget), 0) / adherenceWindow.length
  const avgIntake = adherenceWindow.reduce((sum, l) => sum + l.meals.reduce((day, meal) => day + (+meal.cals || 0), 0), 0) / adherenceWindow.length
  if (!Number.isFinite(avgIntake) || !Number.isFinite(avgTarget) || Math.abs(avgIntake-avgTarget) > 150) return null

  if (weeksIntoCut * 7 >= 14 && mealCoverage >= 0.95 && movementAdherence === 1 && rate >= -0.05 && rate <= 0.05) {
    const protein = proteinTargetForWeight(currentWeight, { factor: proteinFactor })
    return {
      kind: 'mini_refeed', durationDays: 2,
      headline: 'Flat trend — optional 2-day maintenance break',
      reason: `Your trend is flat (~${Math.abs(rate).toFixed(2)} kg/wk) across a fully logged, fully adherent 14-day window.`,
      protocol: [
        `Eat at estimated maintenance (~${Math.round(maintenance)} kcal) for two days.`,
        `Keep protein at ${protein}g and place most additional calories into carbohydrates.`,
        'Return to the normal target on day three; this does not override a higher-priority recovery or safety signal.',
      ],
    }
  }

  const span = _daySpan(trend[0].date, trend[trend.length - 1].date) + 1
  if (weeksIntoCut < 4 || span < 28) return null                       // need a month of context
  if (mealCoverage < 10 / 15) return null
  // only a TRUE plateau qualifies: not losing, but not gaining either —
  // gaining means intake, not adaptation, and the pace coach handles that
  if (rate <= -REFEED_FLAT_RATE_KG || rate >= REFEED_FLAT_RATE_KG) return null

  if (weeksIntoCut >= 8) {
    return {
      kind: 'break',
      headline: 'Stalled 2+ weeks, 8+ weeks deep — take a diet break',
      reason: `Trend has been flat (~${Math.abs(rate).toFixed(2)} kg/wk) for two weeks after ${Math.floor(weeksIntoCut)} weeks of dieting. Review intake, activity and recovery before assuming the cause.`,
      protocol: [
        `Eat at maintenance (~${Math.round(maintenance)} kcal) for ONE FULL WEEK. This is a reset, not a cheat.`,
        `Keep protein at ${proteinTargetForWeight(currentWeight, { factor: proteinFactor })}g and keep training — most of the scale jump will be water/glycogen.`,
        'After the week, review the trend and resume the calculated deficit if appropriate; a break does not guarantee faster loss.',
      ],
    }
  }
  return {
    kind: 'refeed',
    headline: 'Genuine plateau — schedule a refeed day',
    reason: `Trend has been flat (~${Math.abs(rate).toFixed(2)} kg/wk) for two weeks while you've been in a deficit. A planned maintenance day may help adherence and training; it does not guarantee faster fat loss.`,
    protocol: [
      `Pick ONE day (ideally a hard training day): eat at maintenance (~${Math.round(maintenance)} kcal).`,
      `Put the extra calories almost entirely into CARBS — keep protein at ${proteinTargetForWeight(currentWeight, { factor: proteinFactor })}g, fat stays low.`,
      'Scale weight can rise temporarily with extra carbohydrate intake. Review the trend rather than treating one weigh-in as fat gain.',
    ],
  }
}

export function macrosFromCalories(calTarget, proteinG = PROTEIN_CONFIG.min, currentWeightKg = null, proteinOptions = {}) {
  const targetProteinG = currentWeightKg != null
    ? proteinTargetForWeight(currentWeightKg, proteinOptions)
    : (Number.isFinite(+proteinG) && +proteinG > 0 ? +proteinG : PROTEIN_CONFIG.min)
  // Cap protein at 60% of a small calorie allowance
  // so the macro grams can never sum past the calorie target
  const p = Math.min(targetProteinG, Math.floor(calTarget * 0.6 / 4))
  const remaining = Math.max(calTarget - p * 4, 0)
  return {
    calTarget,
    proteinG: p,
    proteinTargetG: targetProteinG,
    carbG: Math.round(remaining * 0.5 / 4),
    fatG:  Math.round(remaining * 0.5 / 9),
    // fibre: evidence-based ~14g per 1000 kcal, floored at 15g
    fiberG: calTarget > 0 ? Math.max(15, Math.round(calTarget * 14 / 1000)) : 0,
  }
}

// The final allowance is resolved once; removed schedule settings have no input.
export function buildDayPlan({baseTarget,maintenance,floor=MIN_CALS,activityCredit=0,currentWeightKg=null,proteinFactor=PROTEIN_CONFIG.factor}) {
  const minimum=Math.max(MIN_CALS,Math.round(floor));
  const neutral=Math.max(minimum,Math.round(baseTarget));
  const eatTarget=Math.max(minimum,neutral+(Number.isFinite(+activityCredit)?Math.round(+activityCredit):0));
  return {eatTarget,...macrosFromCalories(eatTarget,null,currentWeightKg,{factor:proteinFactor}),maintenance:Math.round(maintenance),deficit:Math.round(maintenance-eatTarget),baseTarget:neutral,activityNeutralTarget:neutral,activityCredit:eatTarget-neutral};
}

export const ENGINE_CONST = {
  SAFE_RATE, IDEAL_RATE, PROTEIN_CONFIG, DEFAULT_MAX_STEP_BUDGET,
}
