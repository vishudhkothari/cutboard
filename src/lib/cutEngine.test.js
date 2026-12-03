import test from 'node:test'
import assert from 'node:assert/strict'
import {
  proteinTargetForWeight,
  compositeEnergyDensity,
  evaluateMuscleRisk,
  suggestRefeed,
  inferBodyComp,
} from './cutEngine.js'

test('protein target scales with weight and respects configured bounds', () => {
  assert.equal(proteinTargetForWeight(80), 160)
  assert.equal(proteinTargetForWeight(40), 110)
  assert.equal(proteinTargetForWeight(140), 220)
  assert.equal(proteinTargetForWeight(80, { factor: 1.8 }), 144)
})

test('composite energy density defaults to 85% fat loss and responds to composition', () => {
  assert.equal(compositeEnergyDensity(), 8260)
  assert.equal(compositeEnergyDensity(1), 9400)
  assert.equal(compositeEnergyDensity(0), 1800)
})

test('composition model exposes current modeled lean mass for goal calculations', () => {
  const result = inferBodyComp({
    logs: [
      { date: '2026-01-01', weight: 80 },
      { date: '2026-01-08', weight: 70 },
    ],
    anchor: { date: '2026-01-01', weight: 80, bf: 20 },
    strengthSignal: 'same',
    startDate: '2026-01-01',
  })
  assert.ok(result.leanMass < 64)
})

test('one Down report is watch-only, two consecutive reports confirm muscle risk', () => {
  assert.equal(evaluateMuscleRisk({ strengthReports: [{ weekKey: 1, signal: 'down' }] }).confirmed, false)
  assert.equal(evaluateMuscleRisk({ strengthReports: [
    { weekKey: 1, signal: 'down' },
    { weekKey: 2, signal: 'down' },
  ] }).confirmed, true)
})

test('two-day mini-refeed requires complete logging and movement adherence', () => {
  const logs = Array.from({ length: 15 }, (_, i) => {
    const d = new Date('2026-01-01T12:00:00')
    d.setDate(d.getDate() + i)
    const date = d.toISOString().slice(0, 10)
    return { date, weight: 80, meals: [{ cals: 1800 }], foodComplete:true }
  })
  const result = suggestRefeed({ logs, weeksIntoCut: 3, maintenance: 2400, currentWeight: 80, movementAdherence: 1 })
  assert.equal(result.kind, 'mini_refeed')
  assert.equal(result.durationDays, 2)
})

test('a flat scale with missing food cannot establish a refeed-worthy plateau', () => {
  const logs=Array.from({length:36},(_,i)=>({date:new Date(Date.UTC(2026,0,1+i)).toISOString().slice(0,10),weight:80,meals:[],foodComplete:false}));
  assert.equal(suggestRefeed({logs,weeksIntoCut:6,maintenance:2400,targetCalories:1800,currentWeight:80,movementAdherence:1}),null)
})

test('complete food above the plan cannot trigger an adherence-based mini-refeed', () => {
  const logs=Array.from({length:36},(_,i)=>({date:new Date(Date.UTC(2026,0,1+i)).toISOString().slice(0,10),weight:80,meals:[{cals:3500}],foodComplete:true}));
  assert.equal(suggestRefeed({logs,weeksIntoCut:6,maintenance:2400,targetCalories:1800,currentWeight:80,movementAdherence:1}),null)
})

test('a qualifying plateau expires when its weigh-ins are stale', () => {
  const logs = Array.from({ length: 30 }, (_, i) => ({
    date: new Date(Date.UTC(2026, 0, 1 + i)).toISOString().slice(0, 10),
    weight: 80, meals: [{ cals: 1800 }],
  }))
  const input = { logs, weeksIntoCut: 9, maintenance: 2400, targetCalories: 1800, currentWeight: 80 }
  assert.equal(suggestRefeed({ ...input, asOfDate: '2026-01-31' })?.kind, 'break')
  assert.equal(suggestRefeed({ ...input, asOfDate: '2026-03-01' }), null)
})
