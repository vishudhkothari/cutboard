import { normalizeProfile, numeric, validDate } from "./modelInputs.js";
import { sameJSON } from "./jsonValue.js";

// A v2 timestamp belongs to the whole document, not its profile or each day.
// Preserve both stores; a meal edit cannot establish which profile is correct.
export function restoredSetup(classic, document, newer = false) {
  const p = document?.profile;
  if (!p || (classic && (classic.modelVersion >= 3 || !newer || document.needsProfileReview)))
    return classic || null;
  const days = Math.round(
    (Date.parse(p.goalDate) - Date.parse(p.startDate)) / 86400000,
  );
  const mapped = {
    name: p.name,
    age: p.age,
    height: p.height,
    sex: p.sex,
    startWeight: p.startWeight,
    goalWeight: p.goalWeight,
    startDate: p.startDate,
    cutLength: days,
    stepGoal: p.baselineSteps,
    activity: p.activity || "",
    startBF: null,
    goalBF: null,
    trainingDays: [],
  };
  if (!classic) return {
    ...mapped, profileNeedsReview: true,
    profileReviewIssues: ["Review the restored profile, including your usual activity level, before using a calorie target."],
  };
  const original = normalizeProfile(classic).value;
  const imported = {};
  const conflicts = [];
  for (const [key, label] of [
    ["age", "age"], ["height", "height"], ["sex", "sex"],
    ["startWeight", "starting weight"], ["goalWeight", "target weight"],
    ["startDate", "start date"], ["cutLength", "cut length"], ["stepGoal", "usual steps"], ["activity", "activity"],
  ]) {
    if (mapped[key] == null || mapped[key] === "" || (key === "cutLength" && !Number.isFinite(days))) continue;
    const a = numeric(original[key]) ?? String(original[key]).toLowerCase();
    const b = numeric(mapped[key]) ?? String(mapped[key]).toLowerCase();
    if (a !== b) {
      conflicts.push({ key, label, original: original[key], imported: mapped[key] });
      imported[key] = mapped[key];
    }
  }
  return conflicts.length ? {
    ...classic, profileNeedsReview: true, profileConflicts: conflicts, profileImportedValues: imported,
    profileReviewIssues: [`Saved versions disagree on ${conflicts.map(item => item.label).join(", ")}. Compare both versions, then save the profile.`],
  } : classic;
}

const sameMeal = (a, b) => ["name", "cals", "protein", "carbs", "fat", "fiber"].every(key =>
  key === "name" ? (a?.[key] || "") === (b?.[key] || "") :
    (numeric(a?.[key]) ?? 0) === (numeric(b?.[key]) ?? 0)) &&
  ["foodId", "recipeId", "micros"].every(key => sameJSON(a?.[key] ?? null, b?.[key] ?? null)) &&
  numeric(a?.amount)===numeric(b?.amount);
function changedFacts(original, imported) {
  const fields = [];
  for (const key of ["weight", "steps", "sleep"])
    if (Object.hasOwn(imported, key) && numeric(imported[key]) !== numeric(original[key])) fields.push(key);
  const originalMeals = Array.isArray(original.meals) ? original.meals : [];
  if (Array.isArray(imported.meals) && (
    imported.meals.length !== originalMeals.length ||
    // A deliberate historical zero is a food fact, unlike ordinary retired
    // sign-off metadata. Do not silently discard a newly imported zero day.
    (imported.meals.length === 0 && imported.foodComplete === true && original.foodComplete !== true) ||
    imported.meals.some((meal, i) => !sameMeal(meal, originalMeals[i]))
  )) fields.push("meals");
  for (const key of ["notes", "measurements", "sleepQuality", "zone2Sessions"])
    if (Object.hasOwn(imported, key) && !sameJSON(imported[key] ?? null, original[key] ?? null)) fields.push(key);
  return fields;
}

export function restoredLogs(rows, documentRow) {
  const classic = new Map();
  for (const row of rows) {
    const date = row.key?.startsWith("log:") && row.key.slice(4);
    if (!validDate(date) || !row.value || typeof row.value !== "object" || Array.isArray(row.value)) continue;
    classic.set(date, { ...row, value: { ...row.value, date } });
  }
  const importedLogs = documentRow?.value?.logs;
  for (const log of Array.isArray(importedLogs) ? importedLogs : []) {
    if (!validDate(log?.date)) continue;
    const old = classic.get(log.date);
    if (old?.value?.planSnapshot?.modelVersion >= 3) continue;
    if (
      old &&
      (!documentRow.updated_at ||
        (old.updated_at && old.updated_at >= documentRow.updated_at))
    )
      continue;
    const fields = old ? changedFacts(old.value, log) : [];
    if (old && !fields.length) continue;
    const versions = fields.length ? {
      original: dayFacts(old.value, fields), imported: dayFacts(log, fields),
    } : null;
    const merged = { ...old?.value, ...log, planSnapshot: old?.value?.planSnapshot ?? log.planSnapshot ?? null };
    if (old?.value?.foodComplete === true && old.value.meals?.length === 0 &&
        log.meals?.length === 0 && !fields.includes("meals")) merged.foodComplete = true;
    classic.set(log.date, {
      key: `log:${log.date}`,
      value: versions ? { ...merged, recordNeedsReview: true, recordReviewFields: fields, recordReviewVersions: versions } : merged,
    });
  }
  return [...classic.values()]
    .map((r) => r.value)
    .sort((a, b) => a.date.localeCompare(b.date));
}

function dayFacts(log, fields) {
  const keys = fields.includes("meals") ? [...fields, "foodComplete"] : fields;
  return Object.fromEntries(keys.map(key => [key, log[key] ?? null]));
}

// Confirmation resolves the facts the user corrected. Keep the source
// versions for any other disputes so a later review cannot undo the edit.
export function resolveEditedFacts(before, log) {
  if (!log.recordNeedsReview) return log;
  const changed = changedFacts(before, log);
  const remaining = log.recordReviewFields.filter(key => !changed.includes(key));
  if (remaining.length === log.recordReviewFields.length) return log;
  const next = { ...log, recordReviewFields: remaining };
  if (!remaining.length) {
    delete next.recordNeedsReview;
    delete next.recordReviewFields;
    delete next.recordReviewVersions;
  } else if (log.recordReviewVersions) {
    const { original, imported } = log.recordReviewVersions;
    next.recordReviewVersions = {
      original: dayFacts(original ?? {}, remaining),
      imported: dayFacts(imported ?? {}, remaining),
    };
  }
  return next;
}
