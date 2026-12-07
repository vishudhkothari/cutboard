// One daily budget: logged activity, a bounded deficit, and weekly calibration
// from saved food, steps and morning weigh-ins. No daily sign-off is needed.
import {
  buildDayPlan,
  macrosFromCalories,
  analyzeTDEE,
  inferBodyComp,
  ENGINE_CONST,
  LEARN_DAYS,
  evaluateMuscleRisk,
  objectiveE1rmTrend,
} from "./cutEngine.js";

import {
  normalizeProfile,
  normalizeLogs,
  weightEvidence,
  numeric,
  median,
  validDate,
  completeFood,
  hasSteps,
  reviewFields,
  withinCalorieTarget,
  bodyFatGoalWeight,
  goalContextKey,
} from "./modelInputs.js";
import { daySpan, shiftDay, today } from "./calendar.js";

export { completeFood, hasSteps } from "./modelInputs.js";
export { daySpan, shiftDay, today } from "./calendar.js";

export const STEP_KCAL_PER_1000 = 40;
export const ENERGY_DENSITY = 7700;
export const MODEL_VERSION = 10;
const MINIMUM_LOSS_RATE = 0.1;
const finite = (x) =>
  (typeof x === "number" || (typeof x === "string" && x.trim() !== "")) &&
  Number.isFinite(+x);
const clamp = (x, lo, hi) => Math.min(hi, Math.max(lo, x));
const multipliers = {
  sed: 1.15,
  light: 1.3,
  mod: 1.45,
  active: 1.6,
  extra: 1.75,
};
const weekStart = (start, date) =>
  shiftDay(start, Math.floor(daySpan(start, date) / 7) * 7);
const hasCalibrationLog = (log) =>
  completeFood(log) || hasSteps(log) || (log.weight != null && !reviewFields(log).includes("weight"));
const hasFoodAndSteps = (log) => completeFood(log) && hasSteps(log);
function dateIndex(rows, date, after = false) {
  let start = 0, end = rows.length;
  while (start < end) {
    const middle = Math.floor((start + end) / 2);
    if (rows[middle].date < date || (after && rows[middle].date === date)) start = middle + 1;
    else end = middle;
  }
  return start;
}

const dateRange = (rows, first, last) => rows.slice(dateIndex(rows, first), dateIndex(rows, last, true));
const meanWeight = (weighIns) => weighIns.reduce((sum, log) => sum + log.weight, 0) / weighIns.length;

function trendWeighIns(weighIns, date) {
  const week = dateRange(weighIns, shiftDay(date, -6), date);
  return week.length >= 3 ? week : week.slice(-1);
}

// Accepts weigh-ins that passed validation, sorted by date.
export function weeklyTrendWeight(weighIns, date) {
  const week = trendWeighIns(weighIns, date);
  return week.length ? meanWeight(week) : null;
}

function cached(cache, key, compute) {
  if (!cache) return compute();
  if (!cache.has(key)) cache.set(key, compute());
  return cache.get(key);
}
export const stepCalories = (count) =>
  Math.round(((finite(count) ? +count : 0) * STEP_KCAL_PER_1000) / 1000);

export function movementCredit(setup, log) {
  const final = hasSteps(log);
  const delta = final
    ? +log.steps - Math.max(0, +setup.stepGoal || 0)
    : 0;
  const stepCredit = stepCalories(delta);
  return { stepCredit, total: stepCredit, final };
}

export function restingEnergy(setup, weightKg) {
  const weight = finite(weightKg) && +weightKg > 0 ? +weightKg : 70;
  const height =
    finite(setup.height) && +setup.height > 0 ? +setup.height : 175;
  const age = finite(setup.age) && +setup.age > 0 ? +setup.age : 25;
  // Use one adult RMR prior. A visual/scale body-fat estimate must not choose
  // a different energy equation or imply that starting BF is current BF.
  return 10 * weight +
        6.25 * height -
        5 * age +
        (setup.sex === "female" ? -161 : 5);
}
function referenceAt(setup, logs, date) {
  for (
    let review = date;
    review >= setup.startDate;
    review = shiftDay(review, -7)
  ) {
    const from = shiftDay(review, -6);
    const values = dateRange(logs, from, review).filter(l => finite(l.weight)).map(l => l.weight);
    if (values.length >= 3) return { date: review, weight: median(values) };
  }
  return { date: setup.startDate, weight: setup.startWeight };
}
function goalReachedDate(logs, goalWeight, startDate) {
  if (!finite(goalWeight)) return null;
  const weighed = logs.filter(
    (l) => finite(l.weight) && +l.weight >= 35 && +l.weight <= 350,
  );
  let first = 0;
  for (const [index, log] of weighed.entries()) {
    if (daySpan(startDate, log.date) < 7) continue;
    const from = shiftDay(log.date, -6);
    while (weighed[first].date < from) first++;
    const values = weighed.slice(first, index + 1);
    if (
      values.length >= 3 &&
      values.filter((w) => +w.weight <= goalWeight).length >
        values.length / 2 &&
      values.reduce((difference, w) => difference + (Number(w.weight) - goalWeight), 0) <= 1e-9
    )
      return log.date;
  }
  return null;
}

function calibrate(setup, records, evidence, asOfDate, maintenanceSince, formulaFor, windowCache, outliers) {
  const start = setup.startDate;
  const learningStart = setup.calibrationSince > start ? setup.calibrationSince : start;
  const logged = records.filter(l => l.date >= start && hasCalibrationLog(l));
  const learningLogs = logged.filter(l => l.date >= learningStart);
  const firstReviewDue = learningLogs[LEARN_DAYS - 1]?.date ?? null;
  const daysRemaining = Math.max(0, LEARN_DAYS - learningLogs.length);
  const learningEvidence = evidence.filter(l => l.date >= learningStart);
  const resume = maintenanceSince && shiftDay(maintenanceSince, 28);
  const onHold = date => maintenanceSince && date >= maintenanceSince && date < resume;
  const analyze = date => {
    const from = shiftDay(date, -27);
    const afterTransition = resume && date >= resume ? shiftDay(maintenanceSince, 14) : learningStart;
    const first = from > afterTransition ? from : afterTransition;
    // The underlying facts are fixed for this replay. Only the start of the
    // window and the weights excluded as outliers can vary between as-of dates.
    const key = windowCache && [first, date, ...outliers.filter(day => day >= first && day <= date)].join('|');
    return cached(windowCache, key, () => analyzeTDEE(dateRange(learningEvidence, first, date), {
      windowDays: 28,
      asOfDate: date,
      fatFraction: (ENERGY_DENSITY - 1800) / (9400 - 1800),
      activityForLog: l => movementCredit(setup, l).total,
    }));
  };
  const plausible = (estimate, formula) => estimate && estimate.tdee >= formula * .65 && estimate.tdee <= formula * 1.5;
  const history = new Map();
  let estimate = null, lastReview = null, correction = 0, fingerprint = null;
  const dates = new Set();
  if (firstReviewDue && learningEvidence.some(hasFoodAndSteps)) {
    // Every possible first review has a morning weight within three days.
    // This also covers a first review between regular weekly review dates.
    for (const l of learningEvidence) {
      if (l.weight == null) continue;
      for (let offset = 0; offset <= 3; offset++) {
        const date = shiftDay(l.date, offset);
        if (date >= firstReviewDue && date <= asOfDate) dates.add(date);
      }
    }
  }
  let todayAnalysis;
  for (const date of [...dates].sort()) {
    if (onHold(date)) continue;
    if (lastReview && (daySpan(start, date) % 7 !== 0 || daySpan(lastReview, date) < 7)) continue;
    const analysis = analyze(date);
    if (date === asOfDate) todayAnalysis = analysis;
    const candidate = analysis.estimate;
    if (!candidate) continue;
    const formula = formulaFor(weekStart(start, date));
    if (!plausible(candidate, formula)) continue;
    const key = `${candidate.firstDate}:${candidate.lastDate}:${candidate.tdee}:${candidate.avgIntake}`;
    if (key === fingerprint) continue;
    correction += clamp((candidate.tdee - formula - correction) * .5, -100, 100);
    estimate = candidate;
    lastReview = date;
    fingerprint = key;
    history.set(date, correction);
  }

  const hold = onHold(asOfDate);
  const input = firstReviewDue && !hold ? todayAnalysis ?? analyze(asOfDate) : null;
  const outsideRange = input?.estimate && !plausible(input.estimate, formulaFor(weekStart(start, asOfDate)));
  let status, nextReviewDate = null, reason = null;
  if (hold) {
    status = "transition_hold";
    reason = "Holding calibration while maintenance water weight settles.";
    nextReviewDate = lastReview ? shiftDay(weekStart(start, shiftDay(resume, -1)), 7) : resume;
  } else if (daysRemaining) {
    status = "learning";
    const loggedToday = learningLogs.at(-1)?.date === asOfDate;
    const nextLogDate = asOfDate < start ? start : shiftDay(asOfDate, loggedToday ? 1 : 0);
    nextReviewDate = shiftDay(nextLogDate, daysRemaining - 1);
    reason = `The first calorie review is due after ${daysRemaining} more logged ${daysRemaining === 1 ? "day" : "days"}.`;
  } else {
    status = input?.estimate && !outsideRange ? "calibrated" : "needs_data";
    reason = outsideRange
      ? "The observed maintenance estimate is outside the formula's review range. Check food, steps and profile assumptions."
      : input?.reason;
    if (lastReview) {
      nextReviewDate = shiftDay(weekStart(start, asOfDate), 7);
      if (daySpan(lastReview, nextReviewDate) < 7) nextReviewDate = shiftDay(nextReviewDate, 7);
    }
  }
  const calibration = {
    status, reason, learningStart, learningGoal: LEARN_DAYS, daysRemaining, firstReviewDue,
    loggedDays: logged.length,
    foodDays: logged.filter(completeFood).length,
    stepDays: logged.filter(hasSteps).length,
    weighIns: logged.filter(l => l.weight != null).length,
    lastAcceptedReview: lastReview,
    nextReviewDate,
    nextPlanReviewDate: shiftDay(weekStart(start, asOfDate < start ? start : asOfDate), 7),
    firstEligibleReviewDate: firstReviewDue || (status === "learning" ? nextReviewDate : null),
    missingFoodDates: input?.missingFoodDates ?? [],
    missingStepsDates: input?.missingStepsDates ?? [],
  };
  return { history, correction, estimate, calibration };
}

const roundRate = (value) => Math.round(value * 100) / 100;
function invalidEnergy(profile, inputIssues) {
  return {
    valid:false, profile, inputIssues, records:[], target:null, base:null,
    bmr:null, floor:null, curW:null, deficit:null, effMaint:null,
    activityCredit:0, stepCredit:0, phase:"review_profile", isDataDriven:false,
    calibration:{status:"review_profile",loggedDays:0,foodDays:0,stepDays:0,weighIns:0},
  };
}
function lossBetween(earlier, later) {
  const origin = earlier[0].date;
  const meanDay = rows => rows.reduce((sum, log) => sum + daySpan(origin, log.date), 0) / rows.length;
  return (meanWeight(earlier) - meanWeight(later)) * 7 / (meanDay(later) - meanDay(earlier));
}

function weeklyLoss(logs, asOfDate, start) {
  const from = shiftDay(asOfDate, -13), middle = shiftDay(asOfDate, -6);
  const weighed = dateRange(logs, from > start ? from : start, asOfDate).filter(l => finite(l.weight));
  const recent = weighed.filter((l) => l.date >= middle);
  const previous = weighed.filter(
    (l) => l.date < middle,
  );
  const canMeasure =
    daySpan(start, asOfDate) + 1 >= LEARN_DAYS &&
    recent.length >= 3 &&
    previous.length >= 3 &&
    daySpan(recent.at(-1).date, asOfDate) <= 3 &&
    daySpan(previous[0].date, recent.at(-1).date) >= 10;
  return canMeasure ? lossBetween(previous, recent) : null;
}

const deficitCapacity = (base, weight, floor) => Math.max(0,
  Math.min(base * .25, weight * ENGINE_CONST.SAFE_RATE * ENERGY_DENSITY / 7, base - floor));

function strengthAt(reports, workouts, logs, date) {
  return evaluateMuscleRisk({
    strengthReports:reports.filter(r => r.recordedAt >= shiftDay(date, -13) && r.recordedAt <= date),
    e1rmTrend:objectiveE1rmTrend(workouts, date, logs),
  });
}

// Judge finished food days against what was issued for each date. Legacy
// records use the baseline in effect that week, plus that day's movement.
function foodEvidence(logs, date, setup, floor, baselineOn) {
  const middle = shiftDay(date, -7), first = shiftDay(date, -14);
  const counts = [0, 0], matchedSteps = [0, 0];
  let calories = 0, allowance = 0;
  for (const l of dateRange(logs, first, shiftDay(date, -1))) {
    if (!completeFood(l)) continue;
    const snapshot = l.planSnapshot;
    const issued = snapshot?.source !== "reconstructed" ? numeric(snapshot?.eatTarget) : null;
    const target = issued ?? Math.max(floor, baselineOn(l.date) + movementCredit(setup, l).total);
    if (target <= 0) continue;
    const week = l.date < middle ? 0 : 1;
    counts[week]++;
    if (hasSteps(l)) matchedSteps[week]++;
    calories += l.meals.reduce((sum, meal) => sum + Number(meal.cals), 0);
    allowance += target;
  }
  const days = counts[0] + counts[1];
  return { ready:matchedSteps.every(count => count >= 6), days,
    intake:days ? Math.round(calories / days) : null, allowance:days ? Math.round(allowance / days) : null };
}

function decideFood({ date, target, lastChange, base, floor, capacity, weight, plannedRate, loss, priorLoss, food, risk, calibrated, manual }) {
  const fast = weight * ENGINE_CONST.SAFE_RATE * 1.1;
  const onBudget = food.ready && withinCalorieTarget(food.intake, food.allowance);
  const cooldown = lastChange && daySpan(lastChange, date) < 14;
  let change = 0, reason;
  if (loss > fast && onBudget && (priorLoss > fast || risk.confirmed) && !cooldown) {
    change = Math.max(0, Math.min(100, base - target));
    reason = change ? "Loss is repeatedly fast or accompanied by declining strength. Increase the baseline allowance." : "Loss is fast at the estimated maintenance allowance. Review the trend and recovery.";
  } else if (loss > fast || risk.confirmed || risk.watch) {
    reason = food.ready && !onBudget && food.intake < food.allowance
      ? "Recovery review. Bring intake back to the issued allowance before considering a change."
      : "Hold the allowance and review the recent weight and strength trend.";
  } else if (loss == null || !food.ready) {
    reason = "Keep the current allowance. Food reviews compare two weeks of logged intake, steps and morning weights.";
  } else if (!onBudget) {
    reason = `Hold the allowance. Logged intake averaged ${food.intake} kcal against an issued ${food.allowance} kcal.`;
  } else if (loss >= plannedRate * .75) {
    reason = "Weight is falling at the planned pace. Keep the allowance.";
  } else if (!calibrated || priorLoss == null || priorLoss >= plannedRate * .75) {
    reason = "Hold the allowance until two weekly reviews show slow progress and maintenance can be estimated.";
  } else if (cooldown) {
    reason = "Hold the allowance for 14 days after the last adjustment.";
  } else {
    change = -100;
    reason = "Two reviews show slow progress at the issued allowance. Reduce the baseline by one step.";
  }
  const suggested = Math.max(floor, Math.round(base - capacity), target + change);
  if (suggested > target + change) reason = "The planning limit sets the minimum suggested baseline allowance.";
  const next = manual ? target : suggested;
  return { date, previousTarget:target, target:next, suggestedTarget:suggested, reason, food,
    lastChange:next !== target ? date : lastChange };
}

function weeklyFoodPlan({ setup, logs, asOfDate, reviewDate, floor, formulaFor, referenceFor, calibrationHistory, reports, workouts, decisionCache, outliers }) {
  const start = [setup.startDate, setup.goalChangedAt, setup.calibrationSince, setup.foodPlanSince]
    .filter(d => validDate(d) && d <= asOfDate).sort().at(-1) || setup.startDate;
  const startWeight = start === setup.startDate ? setup.startWeight : referenceFor(start).weight;
  const goalDate = shiftDay(setup.startDate, setup.cutLength);
  const remaining = daySpan(start, goalDate);
  const request = remaining > 0 ? Math.max(0, startWeight - setup.goalWeight) * ENERGY_DENSITY / remaining
    : startWeight * ENGINE_CONST.IDEAL_RATE * ENERGY_DENSITY / 7;
  const learnedCorrection = [...calibrationHistory].filter(([date]) => date <= start).at(-1)?.[1] ?? 0;
  const startingBase = Math.round(formulaFor(start) + learnedCorrection);
  const initialDeficit = Math.min(request, deficitCapacity(startingBase, startWeight, floor));
  const manual = setup.manualCalTarget != null;
  const initial = Math.max(floor, Math.round(manual ? setup.manualCalTarget : startingBase - initialDeficit));
  let decision = { date:start, target:initial, previousTarget:initial, suggestedTarget:initial, lastChange:null,
    reason:"Starting allowance at usual steps. The next weekly review checks progress." };
  const baselines = new Map([[start, initial]]);
  const baselineOn = date => {
    const week = weekStart(setup.startDate, date);
    return baselines.get(week) ?? initial;
  };
  // Include both ends of each logged week. Empty stretches do not produce
  // a sequence of changes, and the last issued allowance carries forward.
  const dates = new Set([reviewDate]);
  const captures = new Map();
  for (const l of manual ? [] : logs) {
    if (l.date < start) continue;
    const week = weekStart(setup.startDate, l.date);
    dates.add(week);
    dates.add(shiftDay(week, 7));
    const s = l.planSnapshot;
    if (l.date < asOfDate && s && s.source !== "reconstructed" && s.phase === "cut" &&
        !s.isManual && numeric(s.target) > 0) {
      captures.set(week, { log:l, snapshot:s });
    }
  }
  const updates = [...calibrationHistory];
  let correction = 0, update = 0;
  for (const date of [...dates].filter(d => d <= reviewDate).sort()) {
    while (update < updates.length && updates[update][0] <= date) {
      correction = updates[update][1];
      update++;
    }
    if (date < start && shiftDay(date, 7) <= start) continue;
    if (date > start) {
      const weight = referenceFor(date).weight;
      const base = Math.round(formulaFor(date) + correction);
      const capacity = deficitCapacity(base, weight, floor);
      const calibrated = calibrationHistory.has(date);
      // A weekly decision can be replayed for several displayed dates. Its
      // evidence ends on the review date and its issued food inputs cover two weeks.
      const key = decisionCache && [date, start, base, weight, request, decision.target, decision.lastChange, calibrated,
        baselineOn(shiftDay(date, -14)), baselineOn(shiftDay(date, -7)),
        ...outliers.filter(day => day >= shiftDay(date, -33) && day <= date),
      ].join('|');
      decision = cached(decisionCache, key, () => decideFood({ date, target:decision.target, lastChange:decision.lastChange, base, floor, capacity, weight,
        plannedRate:Math.min(request, capacity) * 7 / ENERGY_DENSITY,
        loss:weeklyLoss(logs, date, start), priorLoss:weeklyLoss(logs, shiftDay(date, -7), start),
        food:foodEvidence(logs, date, setup, floor, baselineOn), risk:strengthAt(reports, workouts, logs, date),
        calibrated, manual }));
    }
    const captured = captures.get(date);
    if (captured) {
      const s = captured.snapshot;
      const oldSteps = numeric(s.usualSteps) ?? (hasSteps(captured.log) && finite(s.stepCredit)
        ? captured.log.steps - s.stepCredit * 1000 / STEP_KCAL_PER_1000 : setup.stepGoal);
      const shift = stepCalories(setup.stepGoal - oldSteps);
      const savedTarget = Math.max(floor, Math.round(Number(s.target) + shift));
      const saved = [7, 8, 9, MODEL_VERSION].includes(Number(s.modelVersion)) && s.foodReview?.date === decision.date &&
        finite(s.foodReview.previousTarget) && finite(s.foodReview.suggestedTarget) ? s.foodReview : null;
      decision = saved ? { ...saved, previousTarget:Number(saved.previousTarget) + shift, target:savedTarget,
        suggestedTarget:Number(saved.suggestedTarget) + shift } : { ...decision, target:savedTarget, previousTarget:savedTarget,
        suggestedTarget:savedTarget, lastChange:captured.log.date, reason:"Using the baseline previously issued for this week." };
    }
    baselines.set(date, decision.target);
  }
  return decision;
}

function projectGoal(energy, weighIns, asOfDate) {
  if (energy.phase === "maintenance") return { reached: true };
  if (energy.phase === "planned") {
    return { early: true, reason: `Your cut starts on ${energy.profile.startDate}.` };
  }

  const first = weighIns[0], latest = weighIns.at(-1);
  if (energy.dayCount < LEARN_DAYS || weighIns.length < 6 ||
      daySpan(first.date, latest.date) < 10 || daySpan(latest.date, asOfDate) > 3) {
    return {
      early: true,
      reason: "After two weeks on the cut, a forecast needs at least six weigh-ins spanning ten days, including one in the past four calendar days.",
    };
  }

  const gap = energy.currentWeight - energy.goalWeight;
  if (gap <= 0) {
    return { early: true, reason: "The recent mean is at the goal. Repeated goal-level readings are still needed to confirm maintenance." };
  }

  // Measure net progress across the cut using the mean dates of the actual
  // weigh-ins. Keep the starting sample separate from the current trend.
  const recent = trendWeighIns(weighIns, latest.date);
  const firstWeek = dateRange(weighIns, first.date, shiftDay(first.date, 6))
    .filter(log => log.date < recent[0].date);
  const loss = lossBetween(firstWeek.length >= 3 ? firstWeek : [first], recent);
  const weeklyLossKg = roundRate(loss);
  if (loss < MINIMUM_LOSS_RATE) return { stalled: true, weeklyLossKg };

  const weeks = gap / loss;
  const dateAtWeeks = elapsed => shiftDay(asOfDate, Math.max(1, Math.ceil(elapsed * 7 - 1e-9)));
  return {
    goalWeight: energy.goalWeight,
    kgToGo: roundRate(gap),
    weeklyLossKg,
    weeksMid: Math.round(weeks * 10) / 10,
    dateMid: dateAtWeeks(weeks),
    dateFast: dateAtWeeks(weeks / 1.25),
    dateSlow: dateAtWeeks(weeks / 0.75),
  };
}

function reviewFor(energy, weighIns, asOfDate) {
  const loss = weeklyLoss(weighIns, asOfDate, energy.profile.startDate);
  const canMeasure = loss != null;
  const projection = projectGoal(energy, weighIns, asOfDate);
  const gap = Math.max(0, energy.currentWeight - energy.goalWeight);
  const daysLeft = Math.max(0, daySpan(asOfDate, energy.goalDate));
  const plannedRate =
    (Math.max(0, energy.base - energy.target) * 7) / ENERGY_DENSITY;
  const safeRate = energy.curW * ENGINE_CONST.SAFE_RATE;
  const stats = {
    requiredRateKg: daysLeft ? roundRate((gap * 7) / daysLeft) : null,
    requiredPct: daysLeft
      ? roundRate(((gap * 7) / daysLeft / energy.curW) * 100)
      : null,
    actualRateKg: loss == null ? null : roundRate(loss),
    safeRateKg: roundRate(safeRate),
    idealRateKg: roundRate(plannedRate),
    goalWeight: energy.goalWeight,
    kgToGo: roundRate(gap),
    goalTooAggressive: energy.goalTooAggressive,
  };
  let status, headline, actions;
  if (energy.phase === "maintenance") {
    status = "reached";
    headline = "Maintenance mode";
    actions = [
      "The planned deficit is zero. Continue recording weight, food and movement while the estimate settles.",
    ];
  } else if (energy.phase === "planned") {
    status = "learning";
    headline = "Cut has not started yet";
    actions = [
      `The cut starts on ${energy.profile.startDate}. The current allowance is estimated maintenance.`,
    ];
  } else if (!canMeasure) {
    status = "learning";
    const q = energy.calibration;
    if (q.status === "learning") {
      headline = `Learning progress · ${q.learningGoal - q.daysRemaining} of ${q.learningGoal} logged days`;
      actions = ["The first pace comparison uses two weeks of morning weights."];
    } else {
      headline = "More recent weigh-ins needed to judge pace";
      actions = ["Pace needs three weights in each of the past two weeks, spanning at least ten days, with a weight in the past four calendar days."];
    }
  } else if (energy.deficit <= 0) {
    status = "calorie_hold";
    headline = "This allowance has no planned deficit";
    actions = [
      "Review the fixed calorie override or profile in Today's Target details.",
    ];
  } else if (loss < -MINIMUM_LOSS_RATE) {
    status = "gaining";
    headline = `Recent weight trend is rising ${roundRate(-loss)} kg/week`;
    actions = [
      "Check complete food records and the next calorie review.",
      "Do not add a second calorie cut or punishment step target on top of the displayed budget.",
    ];
  } else if (loss > safeRate * 1.1) {
    status = "too_fast";
    headline = "Recent loss is above the planning ceiling";
    actions = [
      "Review food allowance and recovery before another reduction.",
      "The rate includes scale-weight changes, including water; it is not a measurement of fat loss.",
    ];
  } else if (loss < MINIMUM_LOSS_RATE) {
    status = "too_slow";
    headline = projection.dateMid ? "Recent weight loss has slowed" : "Recent weight trend is flat";
    actions = [
      "Keep logging food, steps and morning weights so maintenance can be reviewed.",
      "Use Today's calorie target; extra steps with their full food credit preserve the same planned deficit.",
    ];
  } else if (loss < plannedRate * .75) {
    status = "too_slow";
    headline = `Losing more slowly than planned: ${roundRate(loss)} kg/week`;
    actions = [
      "The trend is falling, but is below the rate implied by the current allowance.",
      "Keep logging. The next calorie review uses actual intake, steps and weight changes to adjust estimated maintenance.",
      "Use the displayed allowance while it learns; do not stack another reduction on top.",
    ];
  } else {
    status = "on_track";
    headline = `Recent loss: ${roundRate(loss)} kg/week`;
    actions = [
      "Continue the displayed calorie allowance and complete daily records.",
      energy.deadlineMissed
        ? "The original deadline passed; the cut continues within its limits."
        : "Review the trend over several weeks rather than one weigh-in.",
    ];
  }
  const deadlineStatus = energy.phase !== "cut" ? null
    : !daysLeft ? "passed"
    : projection.early ? "learning"
    : projection.stalled || projection.dateMid > energy.goalDate ? "behind" : "on_pace";
  return {
    review: { ...stats, status, headline, actions, deadlineStatus, learning: !canMeasure },
    projection,
    observedWeeklyLoss: loss,
  };
}

export function getAdaptiveTDEE(
  rawSetup,
  rawLogs,
  asOfDate = today(),
  cutIntel = null,
  workoutHistory = [],
) {
  return adaptiveAt(normalizeProfile(rawSetup), rawLogs, asOfDate, cutIntel, workoutHistory);
}

function anchorAt(setup, cutIntel, asOfDate) {
  const anchors = [...(Array.isArray(cutIntel?.anchorHistory) ? cutIntel.anchorHistory : []), cutIntel?.anchor];
  const latest = anchors.filter(anchor => anchor && validDate(anchor.date) &&
    numeric(anchor.weight) >= 35 && numeric(anchor.weight) <= 350 &&
    numeric(anchor.bf) >= 3 && numeric(anchor.bf) <= 65 &&
    anchor.date >= setup.startDate && anchor.date <= asOfDate)
    .sort((a, b) => a.date.localeCompare(b.date)).at(-1);
  return latest ? { ...latest, weight:numeric(latest.weight), bf:numeric(latest.bf) }
    : { date:setup.startDate, weight:setup.startWeight, bf:setup.startBF };
}

function anchorGoalSelection(anchor, contextKey) {
  const goal = anchor.goal;
  if (goal?.contextKey !== contextKey) return null;
  if (goal.source === 'body_fat' && numeric(goal.bf) >= 3 && numeric(goal.bf) <= 60) return goal;
  if (goal.source === 'scale' && numeric(goal.weight) >= 35 && numeric(goal.weight) <= 350) return goal;
  return null;
}

function profileAt(profile, cutIntel, asOfDate) {
  const setup = { ...profile };
  for (const key of ['goalChangedAt', 'calibrationSince', 'foodPlanSince']) {
    if (setup[key] > asOfDate) setup[key] = null;
  }
  const anchor = anchorAt(setup, cutIntel, asOfDate);
  // Saving a re-anchor explicitly selects the goal to use, including profiles
  // whose older auto-filled weight was saved as a scale goal. Later profile
  // goal edits invalidate that selection, even when made on the same date.
  const selection = anchorGoalSelection(anchor, goalContextKey(profile));
  if (selection?.source === 'body_fat') {
    setup.goalSource = 'starting_body_fat';
    setup.goalBF = numeric(selection.bf);
  } else if (selection?.source === 'scale') {
    setup.goalSource = 'scale';
    setup.goalWeight = numeric(selection.weight);
  }
  if (setup.goalSource === 'starting_body_fat') {
    const goal = bodyFatGoalWeight(anchor.weight, anchor.bf, setup.goalBF);
    if (goal != null && goal >= 35 && goal <= 350) {
      setup.goalWeight = goal;
      // Re-plan once from the dated, explicit anchor. Ordinary weigh-ins and
      // inferred lean loss must not move the goal or restart calorie learning.
      for (const key of ['goalChangedAt', 'foodPlanSince']) {
        setup[key] = [setup[key], anchor.date].filter(validDate).sort().at(-1);
      }
    }
  } else if (selection?.source === 'scale' && (profile.goalSource !== 'scale' || setup.goalWeight !== profile.goalWeight)) {
    for (const key of ['goalChangedAt', 'foodPlanSince']) {
      setup[key] = [setup[key], anchor.date].filter(validDate).sort().at(-1);
    }
  }
  return setup;
}

function adaptiveAt(profile, rawLogs, asOfDate, cutIntel, workoutHistory, replay) {
  const checked = { value: profile.value, errors: [...profile.errors] };
  if (!validDate(asOfDate))
    checked.errors.push("The requested date is invalid.");
  if (checked.errors.length)
    return invalidEnergy(checked.value, checked.errors);
  const setup = profileAt(checked.value, cutIntel, asOfDate);
  const from = asOfDate < setup.startDate ? asOfDate : setup.startDate;
  const normalized = replay ? { value: dateRange(replay.normalized.value, from, asOfDate), errors: replay.normalized.errors }
    : normalizeLogs(rawLogs, { startDate: from, endDate: asOfDate });
  const undisputed = normalized.value.map(l => {
    if(!l.recordNeedsReview)return l;
    const fields=new Set(reviewFields(l));
    return {...l,
      weight:fields.has("weight")?null:l.weight,
      steps:fields.has("steps")?null:l.steps,
      sleep:fields.has("sleep")?null:l.sleep,
    };
  });
  const evidence = weightEvidence(undisputed);
  const outliers = new Set(evidence.outliers);
  const scoped = undisputed.map((l) =>
    outliers.has(l.date) ? { ...l, weight: null } : l,
  );
  const startDate = setup.startDate;
  const elapsed = Math.max(0, daySpan(startDate, asOfDate));
  const reviewDate = shiftDay(startDate, Math.floor(elapsed / 7) * 7);
  const references = new Map();
  const referenceFor = date => cached(references, date, () => referenceAt(setup, scoped, date));
  const reference = referenceFor(reviewDate);
  const curW = reference.weight;
  const bmr = Math.round(restingEnergy(setup, curW));
  const multiplier = multipliers[setup.activity];
  const baselineMovement = stepCalories(setup.stepGoal - setup.activityReferenceSteps);
  const formulaFor = (date) =>
    Math.round(
      Math.round(
        restingEnergy(setup, referenceFor(date).weight),
      ) * multiplier + baselineMovement,
    );
  const formulaTDEE = Math.round(bmr * multiplier + baselineMovement);
  const goalWeight = setup.goalWeight;
  const epoch =
    setup.goalChangedAt && setup.goalChangedAt > startDate
      ? setup.goalChangedAt
      : startDate;
  const reachedDate = goalReachedDate(
    scoped.filter((l) => l.date >= epoch),
    goalWeight,
    startDate,
  );
  // Confirmation remains discoverable in historical weigh-ins after a water
  // rebound. An unverified legacy flag cannot end an unfinished cut.
  const maintenanceSince = reachedDate;
  const phase =
    asOfDate < startDate ? "planned" : maintenanceSince ? "maintenance" : "cut";
  const goalDate = shiftDay(startDate, setup.cutLength);
  const deadlineMissed = phase === "cut" && asOfDate >= goalDate;
  const { history:calibrationHistory, correction, estimate, calibration } =
    calibrate(setup, undisputed, scoped, asOfDate, maintenanceSince, formulaFor, replay?.calibration, evidence.outliers);
  const base = Math.round(formulaTDEE + correction);
  if (!Number.isFinite(base) || base <= stepCalories(setup.stepGoal))
    return invalidEnergy(setup,["The usual-step and activity assumptions cannot support a coherent energy estimate. Review the usual steps and activity level in this profile."]);
  const floor = setup.sex === "female" ? 1200 : 1500;
  const capacity = deficitCapacity(base, curW, floor);
  const remainingDays = daySpan(reference.date, goalDate);
  const initialRequest =
    (Math.max(0, setup.startWeight - goalWeight) * ENERGY_DENSITY) /
    setup.cutLength;
  const moderateRequest = (curW * ENGINE_CONST.IDEAL_RATE * ENERGY_DENSITY) / 7;
  const requested = deadlineMissed
    ? Math.min(initialRequest, moderateRequest)
    : (Math.max(0, curW - goalWeight) * ENERGY_DENSITY) /
      Math.max(1, remainingDays);
  const isManual = setup.manualCalTarget != null && phase === "cut";
  const reports = (Array.isArray(cutIntel?.strengthReports) ? cutIntel.strengthReports : []).filter(r =>
    validDate(r?.recordedAt) && ["up", "same", "slight_down", "down"].includes(r.signal) &&
    r.recordedAt >= startDate && r.recordedAt <= asOfDate);
  const workouts = (Array.isArray(workoutHistory) ? workoutHistory : []).filter(w => validDate(w?.date) && w.date >= startDate && w.date <= asOfDate);
  let foodReview = phase === "cut" ? weeklyFoodPlan({ setup, logs:scoped, asOfDate, reviewDate, floor,
    formulaFor, referenceFor, calibrationHistory, reports, workouts, decisionCache: replay?.food, outliers: evidence.outliers }) : null;
  const minimum = Math.max(floor, Math.round(base - capacity));
  if (foodReview && !isManual && foodReview.target < minimum) {
    foodReview = { ...foodReview, previousTarget:foodReview.target, target:minimum, suggestedTarget:minimum,
      lastChange:calibration.lastAcceptedReview > reviewDate ? calibration.lastAcceptedReview : reviewDate,
      reason:"The planning limit raises the previously issued baseline allowance." };
  }
  const target = foodReview?.target ?? Math.max(floor, base);
  const log = scoped.find((l) => l.date === asOfDate);
  const movement = movementCredit(setup, log);
  const dailyTarget = Math.max(floor, target + movement.total);
  const stepPlan = getDynamicStepGoal(setup, scoped, cutIntel?.stepGoal);
  const stepGoal = stepPlan.goal;
  const latestWeighIn = evidence.accepted.at(-1);
  const anchor = anchorAt(setup, cutIntel, asOfDate);
  const goalKey = goalContextKey(checked.value);
  const energy = {
    valid: true,
    modelVersion: MODEL_VERSION,
    profile: setup,
    goalContextKey: goalKey,
    anchorGoalActive: anchorGoalSelection(anchor, goalKey) != null,
    records: scoped,
    inputIssues: [...normalized.errors, ...normalized.value.filter(l => l.recordNeedsReview)
      .map(l => `${l.date}: saved versions disagree; review and confirm this day in Today.`)],
    excludedWeights: evidence.outliers,
    target,
    base,
    bmr,
    floor,
    curW,
    latestWeight: latestWeighIn?.weight ?? setup.startWeight,
    currentWeight: latestWeighIn ? weeklyTrendWeight(evidence.accepted, latestWeighIn.date) : setup.startWeight,
    adj: movement.total,
    deficit: base + movement.total - dailyTarget,
    effMaint: base + movement.total,
    activityCredit: movement.total,
    stepCredit: movement.stepCredit,
    stepGoal,
    stepPlan,
    isManual,
    isDataDriven: estimate != null,
    estimate,
    calibration,
    foodReview,
    manualExceedsLimit:isManual && base - target > capacity + 1,
    phase,
    reachedDate,
    maintenanceSince,
    phaseReason: reachedDate ? "goal" : phase === "planned" ? "start_pending" : null,
    reviewDate,
    referenceDate: reference.date,
    goalDate,
    goalWeight,
    requestedDeficit: Math.round(requested),
    maxDeficit: Math.round(capacity),
    deficitLimit: capacity === Math.max(0, base - floor) ? "food_floor"
      : capacity === base * .25 ? "maintenance_fraction" : "weight_rate",
    atDeficitLimit: phase === "cut" && !isManual && Math.abs(base - target - capacity) <= 1,
    goalTooAggressive:
      phase === "cut" && (deadlineMissed || requested > capacity + 1),
    deadlineMissed,
    stepKcalPer1000: STEP_KCAL_PER_1000,
    dayCount: asOfDate < startDate ? 0 : elapsed + 1,
    daysLeft: Math.max(0, daySpan(asOfDate, goalDate)),
  };
  const risk = strengthAt(reports, workouts, scoped, asOfDate);
  const signal = [...reports].sort((a,b)=>a.recordedAt.localeCompare(b.recordedAt)).at(-1)?.signal??null;
  energy.bodyComp = inferBodyComp({
    logs: scoped,
    anchor,
    strengthSignal: signal === "down" && !risk.confirmed ? null : signal,
    startDate,
  });
  energy.currentBF = energy.bodyComp?.bf ?? anchor.bf;
  energy.anchor=anchor;
  energy.strengthSignal=reports.filter(r=>Number(r.weekKey)===Math.floor(elapsed/7)).at(-1)?.signal??null;
  energy.muscleRisk = risk;
  return { ...energy, ...reviewFor(energy, evidence.accepted, asOfDate) };
}

export function getPlanForDate({
  date,
  asOfDate = today(),
  log,
  setup,
  logs,
  cutIntel = null,
  ignoreSnapshot = false,
  workoutHistory = [],
}) {
  if (log?.date && log.date !== date) log = null;
  log ??= Array.isArray(logs) ? logs.find(l => l.date === date) : null;
  const scoped = [
    ...(Array.isArray(logs) ? logs : []).filter((l) => l.date !== date),
    ...(log ? [{ ...log, date }] : []),
  ];
  const tdee = getAdaptiveTDEE(setup, scoped, date, cutIntel, workoutHistory);
  if (!tdee.valid)
    return {
      eatTarget: null,
      maintenance: null,
      deficit: null,
      energy: tdee,
      modelVersion: MODEL_VERSION,
    };
  const plan = buildDayPlan({
    baseTarget: tdee.target,
    maintenance: tdee.effMaint,
    floor: tdee.floor,
    activityCredit: tdee.activityCredit,
    currentWeightKg: tdee.curW,
    proteinFactor: cutIntel?.proteinFactor,
  });
  const snapshot = log?.planSnapshot;
  if (
    !ignoreSnapshot &&
    date < asOfDate &&
    snapshot?.source !== "reconstructed" &&
    finite(snapshot?.eatTarget) && +snapshot.eatTarget >= 0
  ) {
    const maintenance = finite(snapshot.effMaint)
      ? +snapshot.effMaint
      : plan.maintenance;
    return {
      ...plan,
      ...macrosFromCalories(+snapshot.eatTarget, null, tdee.curW, {
        factor: cutIntel?.proteinFactor,
      }),
      eatTarget: +snapshot.eatTarget,
      maintenance,
      deficit: Math.round(maintenance - snapshot.eatTarget),
      activityNeutralTarget:
        snapshot.activityNeutralTarget ?? snapshot.eatTarget,
      activityCredit: snapshot.activityCredit ?? 0,
      historical: true,
      energy: {
        ...tdee,
        stepGoal: numeric(snapshot.stepGoal) ?? tdee.stepGoal,
        base: finite(snapshot.base) ? +snapshot.base : tdee.base,
        effMaint: maintenance,
        deficit: Math.round(maintenance - snapshot.eatTarget),
        target: finite(snapshot.target)
          ? +snapshot.target
          : +snapshot.eatTarget,
        stepCredit: finite(snapshot.stepCredit) ? +snapshot.stepCredit : 0,
        phase: snapshot.phase || tdee.phase,
      },
    };
  }
  return { ...plan, energy: tdee, modelVersion: MODEL_VERSION };
}

export function createTargetResolver({ setup, logs = [], cutIntel, workoutHistory, asOfDate = today(), currentPlan }) {
  const byDate = new Map(logs.map(l => [l.date, l]));
  const cache = new Map(), weekly = new Map();
  const usualGoal = getDynamicStepGoal(setup, [], cutIntel?.stepGoal).goal;
  const checked = normalizeProfile(setup);
  const { errors } = checked;
  let replay;
  function reconstructed(date, log) {
    if (date === asOfDate && currentPlan) return currentPlan.eatTarget;
    if (errors.length) return null;
    const profile = profileAt(checked.value, cutIntel, date);
    replay ??= { normalized: normalizeLogs(logs, { endDate:asOfDate }), calibration: new Map(), food: new Map() };
    const week = weekStart(profile.startDate, date);
    const rows = dateRange(replay.normalized.value, profile.startDate, date);
    const weights = weightEvidence(rows.filter(l => !reviewFields(l).includes('weight')));
    const epoch = profile.goalChangedAt && profile.goalChangedAt <= date ? profile.goalChangedAt : profile.startDate;
    const since = goalReachedDate(weights.accepted.filter(l => l.date >= epoch), profile.goalWeight, profile.startDate);
    const lastIssued = rows.findLast(l => l.date >= week && l.date < date && l.planSnapshot?.phase === 'cut' &&
      l.planSnapshot.source !== 'reconstructed' && !l.planSnapshot.isManual && numeric(l.planSnapshot.target) > 0);
    const learningStart = profile.calibrationSince > profile.startDate && profile.calibrationSince <= date
      ? profile.calibrationSince : profile.startDate;
    const learningRows = rows.filter(l => l.date >= learningStart && hasCalibrationLog(l));
    const canLearn = learningRows.length >= LEARN_DAYS && learningRows.some(hasFoodAndSteps) &&
      weights.accepted.some(l => l.date >= learningStart);
    // The first usable estimate can change the planning floor midweek. Only
    // share a weekly baseline when it covers the date being reconstructed.
    const key = [week, since, epoch, profile.calibrationSince <= date && profile.calibrationSince,
      profile.foodPlanSince <= date && profile.foodPlanSince, canLearn, lastIssued?.date, ...weights.outliers].join('|');
    let state = weekly.get(key);
    if (!weekly.has(key)) {
      const energy = adaptiveAt(checked, null, date, cutIntel, workoutHistory, replay);
      state = energy.valid ? { target:energy.target, floor:energy.floor } : null;
      const lastReview = energy.calibration.lastAcceptedReview;
      if (!canLearn || (lastReview && lastReview <= week)) weekly.set(key, state);
    }
    return state ? Math.max(state.floor, state.target + movementCredit(profile, log).total) : null;
  }
  return date => {
    if (cache.has(date)) return cache.get(date);
    const log = byDate.get(date);
    const captured = date < asOfDate && log?.planSnapshot?.source !== "reconstructed" ? log?.planSnapshot : null;
    const saved = numeric(captured?.eatTarget), steps = numeric(captured?.stepGoal);
    const targets = { calories:saved != null && saved >= 0 ? saved : reconstructed(date, log),
      steps:steps != null && steps >= 0 && steps <= 100000 ? steps : usualGoal,
      estimated:date < asOfDate && (saved == null || saved < 0 || steps == null || steps < 0 || steps > 100000) };
    cache.set(date, targets);
    return targets;
  };
}

export function createPlanSnapshot(args) {
  const { source = "captured" } = args;
  const plan = getPlanForDate({ ...args, ignoreSnapshot: true });
  const tdee = plan.energy;
  if (!tdee.valid) throw new Error(tdee.inputIssues.join(" "));
  return {
    modelVersion: MODEL_VERSION,
    target: tdee.target,
    isManual: tdee.isManual,
    usualSteps: tdee.profile.stepGoal,
    foodReview: tdee.foodReview,
    base: tdee.base,
    bmr: tdee.bmr,
    floor: tdee.floor,
    effMaint: plan.maintenance,
    activityCredit: tdee.activityCredit,
    activityNeutralTarget: plan.activityNeutralTarget,
    stepCredit: tdee.stepCredit,
    phase: tdee.phase,
    eatTarget: plan.eatTarget,
    deficit: plan.deficit,
    stepGoal: tdee.stepGoal,
    source,
  };
}

// A fitness preference is not a calorie-debt collector. Historical fasting,
// meals and snapshots cannot raise a person's movement prescription.
export function getDynamicStepGoal(setup, _logs = [], prescribedSteps = null) {
  const baseline = clamp(numeric(setup?.stepGoal) ?? 10000, 0, 100000);
  const ceiling = Math.max(
    baseline,
    Math.min(numeric(setup?.userMaxStepBudget) ?? 14000, baseline + 4000),
  );
  const requested = numeric(prescribedSteps) ?? baseline;
  const goal = clamp(Math.round(requested),Math.ceil(baseline),Math.floor(ceiling));
  return {
    goal,
    extra: Math.max(0, goal - baseline),
    reason:
      goal !== requested
        ? "The saved fitness goal exceeds the configured movement range; the displayed goal is capped."
        : null,
    outstandingKcal: 0,
    capped: goal !== requested,
  };
}
