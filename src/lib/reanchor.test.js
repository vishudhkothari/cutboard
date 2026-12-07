import test from 'node:test';
import assert from 'node:assert/strict';
import { inferBodyComp } from './cutEngine.js';
import { normalizeProfile, bodyFatGoalWeight } from './modelInputs.js';
import { getAdaptiveTDEE, getPlanForDate, createTargetResolver, createPlanSnapshot, shiftDay } from './planEngine.js';

const date = '2026-11-12';
const profile = { age:27, height:178, sex:'male', activity:'mod', startWeight:90, startBF:25,
  goalBF:12, startDate:'2026-10-01', cutLength:90, stepGoal:10000 };
const logs = Array.from({ length:43 }, (_, i) => ({ date:shiftDay(profile.startDate, i), weight:90 - i * .1,
  steps:10000, meals:[{ cals:2000 }] }));
const anchor = { date, weight:85.8, bf:15 };

test('normalizing a saved BF goal preserves its source instead of turning it into a scale override', () => {
  const first = normalizeProfile(profile);
  const saved = normalizeProfile(first.value);
  assert.deepEqual(first.errors, []);
  assert.equal(saved.value.goalSource, 'starting_body_fat');
  assert.equal(saved.value.goalWeight, 76.7);
  assert.equal(normalizeProfile({ ...first.value, goalSource:'scale', goalWeight:80 }).value.goalSource, 'scale');
  assert.equal(bodyFatGoalWeight('85.8', '15', '12'), 82.9);
});

test('an explicit re-anchor updates the shared goal, remaining kilos, forecast and adaptive food plan', () => {
  const before = getAdaptiveTDEE(profile, logs, date);
  const after = getAdaptiveTDEE(profile, logs, date, { anchor });
  assert.equal(after.goalWeight, 82.9);
  assert.equal(after.review.goalWeight, after.goalWeight);
  assert.equal(after.projection.goalWeight, after.goalWeight);
  assert.ok(after.projection.kgToGo < before.projection.kgToGo);
  assert.ok(after.projection.dateMid < before.projection.dateMid);
  assert.ok(after.target > before.target, 'the smaller remaining cut needs a smaller deficit');
  assert.equal(after.base, before.base, 'a re-anchor retains the learned maintenance estimate');
  assert.equal(after.calibration.lastAcceptedReview, before.calibration.lastAcceptedReview);
  assert.equal(after.profile.goalChangedAt, date);
  assert.equal(after.profile.foodPlanSince, date);
  const deficit = Math.min((after.curW - after.goalWeight) * 7700 / after.daysLeft, after.maxDeficit);
  assert.equal(after.target, Math.max(after.floor, Math.round(after.base - deficit)));
  assert.equal(profile.goalWeight, undefined, 'read-only planning cannot rewrite the saved profile');
});

test('daily weight and strength estimates cannot move a goal between explicit re-anchors', () => {
  const nextDate = shiftDay(date, 7);
  const nextLogs = [...logs, ...Array.from({ length:7 }, (_, i) => ({ ...logs.at(-1), date:shiftDay(date, i + 1), weight:85.7 - i * .1 }))];
  const after = getAdaptiveTDEE(profile, logs, date, { anchor });
  const later = getAdaptiveTDEE(profile, nextLogs, nextDate, { anchor,
    strengthReports:[{ recordedAt:nextDate, weekKey:7, signal:'down' }] });
  assert.equal(later.goalWeight, after.goalWeight);
  assert.notEqual(later.currentBF, after.currentBF);
});

test('a fixed scale goal stays fixed, and a manual calorie override remains explicit', () => {
  const scaleProfile = { ...profile, goalWeight:76.7 };
  const before = getAdaptiveTDEE(scaleProfile, logs, date);
  const after = getAdaptiveTDEE(scaleProfile, logs, date, { anchor });
  assert.equal(after.goalWeight, before.goalWeight);
  assert.equal(after.target, before.target);
  assert.deepEqual(after.projection, before.projection);
  assert.equal(after.currentBF, 15);
  const manual = getAdaptiveTDEE({ ...profile, manualCalTarget:2000 }, logs, date, { anchor });
  assert.equal(manual.goalWeight, 82.9);
  assert.equal(manual.target, 2000);
  assert.equal(manual.isManual, true);
});

test('fresh composition matches the entered anchor even without a new daily weigh-in', () => {
  const input = { anchor:{ date, weight:80, bf:15 }, strengthSignal:'same', startDate:profile.startDate };
  for (const records of [[], logs, logs.filter(log => log.date < date)]) {
    const result = inferBodyComp({ ...input, logs:records });
    assert.equal(result.bf, 15);
    assert.equal(result.fatMass, 12);
    assert.equal(result.leanMass, 68);
    assert.equal(result.massLost, 0);
    assert.equal(result.fatLost, 0);
    assert.equal(result.leanLost, 0);
  }
});

test('composition uses only observations after the anchor and does not change just as time passes', () => {
  const input = { anchor:{ date, weight:80, bf:15 }, strengthSignal:'same', startDate:profile.startDate };
  const records = [{ date:shiftDay(date, 7), weight:79 }];
  const clean = inferBodyComp({ ...input, logs:records });
  const withOldHistory = inferBodyComp({ ...input, logs:[...logs, ...records] });
  assert.deepEqual(withOldHistory, clean);
  assert.equal(clean.massLost, .1);
  assert.ok(clean.fatLost > 0);
  assert.ok(clean.bf < 15);
});

test('dated anchor history keeps past goals and reconstructed allowances consistent', () => {
  const firstAnchor = { date:shiftDay(date, -9), weight:86.7, bf:20 };
  const intel = { anchor, anchorHistory:[firstAnchor, anchor] };
  const dates = [shiftDay(firstAnchor.date, -1), firstAnchor.date, shiftDay(date, -1), date];
  const resolver = createTargetResolver({ setup:profile, logs, cutIntel:intel, asOfDate:date });
  for (const day of dates) {
    const historicalIntel = day < firstAnchor.date ? null : { anchor:day < date ? firstAnchor : anchor };
    const expected = getAdaptiveTDEE(profile, logs, day, historicalIntel);
    const actual = getAdaptiveTDEE(profile, logs, day, intel);
    assert.equal(actual.goalWeight, expected.goalWeight, day);
    assert.equal(actual.target, expected.target, day);
    const plan = getPlanForDate({ setup:profile, logs, cutIntel:intel, date:day, asOfDate:date });
    assert.equal(resolver(day).calories, plan.eatTarget, day);
  }
});

test('re-anchoring cannot rewrite a captured past allowance', () => {
  const day = shiftDay(date, -1);
  const recorded = logs.find(log => log.date === day);
  const snapshot = createPlanSnapshot({ setup:profile, logs, log:recorded, date:day, asOfDate:day });
  const savedLogs = logs.map(log => log.date === day ? { ...log, planSnapshot:snapshot } : log);
  const plan = getPlanForDate({ setup:profile, logs:savedLogs, date:day, asOfDate:date, cutIntel:{ anchor } });
  assert.equal(plan.eatTarget, snapshot.eatTarget);
  assert.equal(plan.historical, true);
});

test('pre-cut, future and malformed anchors cannot replace a valid dated anchor', () => {
  const valid = { date:shiftDay(date, -7), weight:86.5, bf:20 };
  const expected = getAdaptiveTDEE(profile, logs, date, { anchor:valid });
  for (const bad of [{ ...anchor, date:shiftDay(date, 1) }, { ...anchor, date:'2026-09-30' },
    { ...anchor, bf:null }, { ...anchor, weight:0 }, { ...anchor, date:'2026-02-30' }]) {
    const model = getAdaptiveTDEE(profile, logs, date, { anchor:bad, anchorHistory:[valid] });
    assert.equal(model.goalWeight, expected.goalWeight);
    assert.deepEqual(model.anchor, valid);
  }
});

test('a new BF goal cannot use pre-anchor readings to declare maintenance immediately', () => {
  const model = getAdaptiveTDEE(profile, logs, date, { anchor:{ ...anchor, bf:10 } });
  assert.ok(model.goalWeight > model.currentWeight);
  assert.equal(model.phase, 'cut');
  assert.equal(model.reachedDate, null);
});
