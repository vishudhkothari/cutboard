import { lazy, Suspense, useCallback, useEffect, useMemo, useRef, useState } from 'react'
import { C, F, card, btn, useIsMobile } from './lib/theme'
import { supabase } from './lib/supabase'
import { useAccountStore } from './lib/AccountStore'
import { normalizeProfile, normalizeLog, numeric, validDate, reviewFields } from './lib/modelInputs'
import { createLogDrafts } from './lib/logDrafts'
import { useDailyLogs } from './lib/useDailyLogs'
import { RESOURCE_LABELS, useAccountResources } from './lib/useAccountResources'
import { emptyLog } from './lib/dailyLogs'
import { sameJSON } from './lib/jsonValue'
import { DEMO } from './lib/demo'
import { ENGINE_CONST } from './lib/cutEngine'
import { getPlanForDate, createPlanSnapshot, createTargetResolver, MODEL_VERSION, completeFood, hasSteps } from './lib/planEngine'
import { accountTimeZone, today, shiftDay } from './lib/calendar'
import { Header, TabBar, Spin } from './components/Shell'
import ProfileSettings from './components/ProfileSettings'
import TodayTab from './components/TodayTab'
import DayNavigation from './components/DayNavigation'
import RecordComparison from './components/RecordComparison'
import ErrorBoundary from './lib/ErrorBoundary'
import { downloadBackup, downloadLogCSV } from './lib/dataExport'

const NutritionTab = lazy(() => import('./components/NutritionTab'))
const ProgressTab = lazy(() => import('./components/ProgressTab'))
const WorkoutTab = lazy(() => import('./WorkoutTab'))
const CutIQTab = lazy(() => import('./CutIQTab'))
const buildId = import.meta.env.VITE_BUILD_ID

function getStreaks(logs, asOfDate, proteinTarget) {
  const byDate = new Map(logs.map(log => [log.date, log]))
  const logged = log => !!log && (log.weight != null || completeFood(log) || hasSteps(log))
  const protein = log => !!log && !reviewFields(log).includes('meals') &&
    log.meals.reduce((sum, meal) => sum + (+meal.protein || 0), 0) >= proteinTarget - 10
  const count = predicate => {
    let date = predicate(byDate.get(asOfDate)) ? asOfDate : shiftDay(asOfDate, -1)
    let days = 0
    while (predicate(byDate.get(date))) {
      days++
      date = shiftDay(date, -1)
    }
    return days
  }
  return { logging: count(logged), protein: count(protein) }
}

function localStorageOrNull() {
  try { return window.localStorage } catch { return null }
}

function rememberPhotoCleanup(key, pending) {
  try {
    if (pending) localStorageOrNull()?.setItem(key, '1')
    else localStorageOrNull()?.removeItem(key)
  } catch {
    // The workspace still shows the cleanup result when browser storage is unavailable.
  }
}

function RecoveryPanel({ entries, choose, retry }) {
  if (!entries.length) return null
  return <section style={{ ...card(), margin: '12px auto', maxWidth: 950 }}>
    <h2 style={{ fontSize: 16, marginTop: 0 }}>Unsynced edits remain on this device</h2>
    {entries.map(entry => <div key={entry.draft.date} style={{ marginTop: 12 }}>
      <strong>{entry.draft.date}</strong>
      {entry.error ? <>
        <p role="alert">{entry.error}</p>
        <button type="button" style={btn()} onClick={() => retry(entry.draft)}>Load saved day</button>
      </> : <>
        <RecordComparison original={entry.cloud} imported={entry.draft} left="Cloud" right="Local draft" />
        <button type="button" style={{ ...btn(false, true), marginRight: 8 }} onClick={() => choose(entry, true)}>Restore draft for {entry.draft.date}</button>
        <button type="button" style={btn(false, true)} onClick={() => choose(entry, false)}>Keep cloud version</button>
      </>}
    </div>)}
  </section>
}

export default function AccountWorkspace({ session }) {
  const store = useAccountStore()
  const userId = session.user.id
  const drafts = useMemo(() => createLogDrafts(localStorageOrNull(), userId), [userId])
  const photoCleanupKey = `cutboard:reset-photos:${userId}`
  const [reset, setReset] = useState(() => {
    try { return localStorageOrNull()?.getItem(photoCleanupKey) ? { phase: 'partial' } : null }
    catch { return null }
  })
  const active = useRef(true)
  const resetting = useRef(!!reset)
  const available = useCallback(() => active.current && !resetting.current, [])
  const coreRequest = useRef(0)
  const dateRequest = useRef(0)
  const cancelProfileRead = useCallback(() => { coreRequest.current++ }, [])
  const cancelDateRead = useCallback(() => { dateRequest.current++ }, [])
  const savingProfile = useRef(false)
  const signingOut = useRef(false)
  const [setup, setSetup] = useState(null)
  const [ready, setReady] = useState(false)
  const [dataError, setDataError] = useState('')
  const [actionError, setActionError] = useState('')
  const [settings, setSettings] = useState(false)
  const [tab, setTab] = useState('today')
  const [workoutOpened, setWorkoutOpened] = useState(false)
  const [selection, setSelection] = useState(null)
  const [snapshotRevision, updateSnapshot] = useState(0)
  const issuedRevision = useRef(0)
  const mobile = useIsMobile()

  const {
    logs, recovery, historyIssue, saveError, loadHistory, refreshHistory, readDate,
    queue, resolve, compareDraft, flush, pause, clear,
  } = useDailyLogs(store, drafts, userId)
  const { resources, errors: resourceErrors, ready: resourceReady, load, loadAll, save, drain } = useAccountResources(store, available)
  const { cut_intel: cutIntel, meal_history: mealHistory, shared_foods: customFoods, recipes, workout_history: workoutHistory, routines } = resources

  const timeZone = accountTimeZone(setup)
  const [liveDate, setLiveDate] = useState(() => today(timeZone))
  const byDate = useMemo(() => new Map(logs.map(log => [log.date, log])), [logs])
  const viewedDay = selection?.date <= liveDate ? selection : null
  const viewDate = viewedDay?.date ?? liveDate
  const viewStatus = viewedDay?.status ?? 'ready'
  const viewedRecord = byDate.get(viewDate)
  const editorLog = useMemo(() => normalizeLog(viewedRecord).value ?? emptyLog(viewDate), [viewedRecord, viewDate])
  const currentPlan = useMemo(() => getPlanForDate({
    date: liveDate, asOfDate: liveDate, log: byDate.get(liveDate), setup, logs, cutIntel, workoutHistory,
  }), [liveDate, byDate, setup, logs, cutIntel, workoutHistory])
  const adaptive = currentPlan.energy
  const targetForLog = useMemo(() => createTargetResolver({
    setup, logs, cutIntel, workoutHistory, asOfDate: liveDate, currentPlan,
  }), [setup, logs, cutIntel, workoutHistory, liveDate, currentPlan])
  const dayPlan = useMemo(() => viewDate === liveDate ? currentPlan : getPlanForDate({
    date: viewDate, asOfDate: liveDate, log: viewedRecord, setup, logs, cutIntel, workoutHistory,
  }), [viewDate, liveDate, currentPlan, viewedRecord, setup, logs, cutIntel, workoutHistory])
  const streaks = useMemo(() => getStreaks(adaptive.records, liveDate, currentPlan.proteinG ?? ENGINE_CONST.PROTEIN_CONFIG.min),
    [adaptive.records, liveDate, currentPlan.proteinG])

  const loadData = useCallback(async () => {
    if (!available()) return
    const request = ++coreRequest.current
    const current = () => available() && request === coreRequest.current
    setDataError('')
    store.refreshLegacy?.()
    loadAll()
    try {
      const [profile] = await Promise.all([store.get('setup', { acceptRevision: current }), loadHistory({ initial: true })])
      if (current()) {
        setSetup(profile)
        setReady(true)
      }
    } catch (error) {
      if (current()) setDataError(error.message || 'Unable to load your profile and daily logs.')
    }
  }, [store, loadAll, loadHistory, available])

  useEffect(() => {
    active.current = true
    loadData()
    return () => { active.current = false; cancelProfileRead(); cancelDateRead() }
  }, [loadData, cancelProfileRead, cancelDateRead])

  useEffect(() => {
    const checkDate = () => setLiveDate(today(timeZone))
    const refresh = () => {
      checkDate()
      if (!ready || !available()) return
      store.refreshLegacy?.()
      refreshHistory()
      loadAll()
      if (settings || savingProfile.current) return
      const request = ++coreRequest.current
      const accept = () => available() && !savingProfile.current && request === coreRequest.current
      store.get('setup', { acceptRevision: accept }).then(profile => {
        if (accept()) setSetup(previous => sameJSON(previous, profile) ? previous : profile)
      }).catch(() => {})
    }
    checkDate()
    const interval = setInterval(checkDate, 30000)
    const visible = () => { if (document.visibilityState === 'visible') refresh() }
    window.addEventListener('focus', refresh)
    document.addEventListener('visibilitychange', visible)
    return () => {
      clearInterval(interval)
      window.removeEventListener('focus', refresh)
      document.removeEventListener('visibilitychange', visible)
      cancelProfileRead()
    }
  }, [timeZone, ready, store, settings, refreshHistory, loadAll, available, cancelProfileRead])

  const changeDate = async date => {
    if (!validDate(date) || date > liveDate) return
    const request = ++dateRequest.current
    if (date === liveDate) {
      setSelection(null)
      return
    }
    if (byDate.has(date)) {
      setSelection({ date, status: 'ready' })
      return
    }
    const current = () => available() && request === dateRequest.current
    setSelection({ date, status: 'loading' })
    try {
      await readDate(date, current)
      if (current()) setSelection({ date, status: 'ready' })
    } catch (error) {
      if (current()) setSelection({ date, status: 'error', error: error.message || 'Could not load the selected date.' })
    }
  }

  const saveLog = useCallback((raw, snapshotOnly = false) => {
    if (!available() || !validDate(raw?.date) || raw.date > liveDate) return
    const checked = normalizeLog(raw)
    if (checked.errors.length) { setActionError(checked.errors.join(' ')); return }
    const date = raw.date
    const saved = byDate.get(date)?.planSnapshot ?? raw.planSnapshot
    const captured = date < liveDate && saved?.source !== 'reconstructed' && numeric(saved?.eatTarget) != null && Number(saved.eatTarget) >= 0
    try {
      const planSnapshot = captured ? saved : createPlanSnapshot({
        date, asOfDate: liveDate, log: checked.value, setup, logs, cutIntel, workoutHistory,
        source: date < liveDate ? 'reconstructed' : 'captured',
      })
      setActionError('')
      queue({ ...(snapshotOnly ? raw : checked.value), planSnapshot })
    } catch (error) {
      setActionError(error.message || 'Unable to calculate the target for this day.')
    }
  }, [available, liveDate, byDate, setup, logs, cutIntel, workoutHistory, queue])

  useEffect(() => {
    if (issuedRevision.current === snapshotRevision) return
    issuedRevision.current = snapshotRevision
    const log = byDate.get(liveDate)
    const issued = log?.planSnapshot
    if (adaptive.valid && log && !log.recordNeedsReview &&
        (issued?.target !== adaptive.target || issued?.eatTarget !== currentPlan.eatTarget ||
        issued?.stepGoal !== adaptive.stepGoal || issued?.phase !== adaptive.phase || issued?.isManual !== adaptive.isManual)) {
      saveLog(log, true)
    }
  }, [snapshotRevision, byDate, liveDate, adaptive, currentPlan.eatTarget, saveLog])

  const saveSetup = async raw => {
    if (!available() || savingProfile.current) return false
    const reviewed = { ...raw }
    for (const key of ['profileNeedsReview', 'profileReviewIssues', 'profileConflicts', 'profileImportedValues']) delete reviewed[key]
    const validated = normalizeProfile(reviewed)
    if (validated.errors.length) { setActionError(validated.errors.join(' ')); return false }
    const value = { ...validated.value, modelVersion: MODEL_VERSION }
    const previous = normalizeProfile(setup).value
    value.activityReferenceSteps = adaptive.valid ? previous.activityReferenceSteps : value.stepGoal
    const changed = keys => keys.some(key => value[key] !== previous?.[key])
    const date = today(value.timeZone)
    if (setup && changed(['age', 'height', 'sex', 'activity'])) value.calibrationSince = date
    if (setup && changed(['startDate', 'startWeight', 'goalWeight', 'age', 'height', 'sex', 'activity', 'manualCalTarget', 'cutLength'])) value.foodPlanSince = date
    if (setup && changed(['startDate', 'startWeight', 'goalWeight'])) {
      delete value.maintenanceSince
      value.goalChangedAt = date
    }
    savingProfile.current = true
    coreRequest.current++
    try {
      const result = await store.write('setup', value, userId)
      if (!result.ok) {
        setActionError(result.kind === 'conflict'
          ? 'This profile changed on another device. Reopen the app to load the updated profile.'
          : 'Unable to save your profile. Your changes remain here; please retry.')
        return false
      }
      if (available()) {
        setSetup(value)
        setLiveDate(date)
        if (timeZone !== value.timeZone) { dateRequest.current++; setSelection(null) }
        setSettings(false)
        setActionError('')
        updateSnapshot(value => value + 1)
      }
      return true
    } catch (error) {
      setActionError(error.message || 'Could not save the profile.')
      return false
    } finally { savingProfile.current = false }
  }

  const selectTab = next => {
    if (next === 'workout') setWorkoutOpened(true)
    setTab(next)
  }

  const finishPhotoCleanup = async () => {
    setReset({ phase: 'photos' })
    try {
      await store.clearPhotos()
      rememberPhotoCleanup(photoCleanupKey, false)
      location.reload()
    } catch (error) {
      setReset({ phase: 'partial', error: error.message })
    }
  }

  const resetAllData = async () => {
    if (!available() || savingProfile.current || !confirm('Delete your logs, profile, workouts and photos? Saved recipes stay.')) return
    resetting.current = true
    pause(true)
    setReset({ phase: 'rows' })
    try {
      await drain()
      await store.resetRows({ preserveKeys: ['recipes'] })
    } catch (error) {
      resetting.current = false
      pause(false)
      setReset(null)
      setActionError(error.message || 'The database reset failed. Try again.')
      flush()
      return
    }
    clear()
    rememberPhotoCleanup(photoCleanupKey, true)
    await finishPhotoCleanup()
  }

  const logout = async () => {
    if (signingOut.current) return
    signingOut.current = true
    try {
      if (!await flush()) {
        setActionError('Some edits could not be saved or recovered on this device. Retry saves before signing out.')
        return
      }
      await drain()
      await store.drain?.()
      const { error } = await supabase.auth.signOut({ scope: 'local' })
      if (error && active.current) setActionError(error.message)
    } finally { signingOut.current = false }
  }

  const saveWithReview = async (key, change) => {
    const saved = await save(key, change)
    if (saved && available()) updateSnapshot(value => value + 1)
    return saved
  }

  const saveMealToHistory = meal => save('meal_history', previous => {
    const key = meal.name.trim().toLowerCase()
    const current = previous.find(item => item?.name?.trim().toLowerCase() === key)
    const next = [
      ...previous.filter(item => item?.name?.trim().toLowerCase() !== key),
      { ...meal, count: (Number(current?.count) || (current ? 1 : 0)) + 1, lastUsed: liveDate },
    ]
    return next.sort((a, b) => (Number(b?.count) || 1) - (Number(a?.count) || 1)).slice(0, 100)
  })

  const exportData = async kind => {
    if (kind === 'csv') return downloadLogCSV(logs, liveDate)
    try {
      const [legacyDocument, photoPaths] = await Promise.allSettled([store.get('cutiq:v2'), store.listPhotos()])
      const diagnostics = {
        buildId, modelVersion: MODEL_VERSION, asOfDate: liveDate, timeZone, valid: adaptive.valid, inputIssues: adaptive.inputIssues,
        goalWeight: adaptive.goalWeight, phase: adaptive.phase, bmr: adaptive.bmr,
        usualSteps: adaptive.profile?.stepGoal, activityReferenceSteps: adaptive.profile?.activityReferenceSteps,
        manualCalTarget: adaptive.profile?.manualCalTarget, baselineTDEE: adaptive.base, baselineFood: adaptive.target,
        stepCredit: adaptive.stepCredit, eatTarget: currentPlan.eatTarget, plannedDeficit: currentPlan.deficit,
        calibration: adaptive.calibration, review: adaptive.review,
      }
      downloadBackup({
        diagnostics, setup, logs, unsyncedDrafts: drafts.list(), recipes, mealHistory, cutIntel, customFoods,
        workouts: workoutHistory, routines,
        legacyDocument: legacyDocument.status === 'fulfilled' ? legacyDocument.value : null,
        photoPaths: photoPaths.status === 'fulfilled' ? photoPaths.value : null,
        unavailable: Object.keys(RESOURCE_LABELS).filter(key => !resourceReady[key]),
      }, liveDate)
    } catch (error) { setActionError(error.message || 'Unable to export data.') }
  }

  if (reset) {
    if (reset.phase !== 'partial') return <Spin msg={reset.phase === 'rows' ? 'Resetting account records…' : 'Removing progress photos…'} />
    return <main style={{ ...card(), margin: 24, color: C.text }}>
      <h1 style={{ fontSize: 20 }}>Account records reset</h1>
      <p role="alert">Your recipes were kept. Some progress photos may still be present. {reset.error}</p>
      <button type="button" style={btn(true)} onClick={finishPhotoCleanup}>Retry photo cleanup</button>{' '}
      <button type="button" style={btn()} onClick={() => { rememberPhotoCleanup(photoCleanupKey, false); location.reload() }}>Continue to setup</button>
    </main>
  }

  const issue = actionError || saveError
  if (dataError) return <div role="alert" style={{ ...card(), margin: 24, color: C.red }}>
    {dataError} <button style={btn()} onClick={loadData}>Retry loading</button>{' '}
    {!DEMO && <button style={btn()} onClick={logout}>Sign Out</button>}
  </div>
  if (!ready) return <Spin msg="Loading your data…" />

  const showSettings = !setup || settings || !adaptive.valid
  const displaySetup = adaptive.profile
  const sectionReady = viewStatus === 'ready' || byDate.has(viewDate)
  const changeProgressDate = date => { changeDate(date); selectTab('today') }
  const tabError = Object.entries(resourceErrors).filter(([, message]) => message)
  const renderDayStatus = <div style={{ ...card(), gridColumn: '1/-1' }}>
    {viewStatus === 'error' ? <div role="alert">{selection.error} <button style={btn()} onClick={() => changeDate(viewDate)}>Retry this day</button></div>
      : <span role="status">Loading the selected day…</span>}
  </div>

  return <div style={{ background: C.bg, minHeight: '100vh', fontFamily: F.body, color: C.text, paddingBottom: mobile ? 'calc(74px + env(safe-area-inset-bottom, 0px))' : undefined }}>
    {showSettings ? <ProfileSettings issues={adaptive.inputIssues} saveError={issue} userEmail={session.user.email}
      onSave={saveSetup} existing={setup} buildId={buildId} onCancel={settings && adaptive.valid ? () => { setSettings(false); setActionError('') } : null}
      onLogout={DEMO ? null : logout} onExport={exportData} onReset={resetAllData} /> : <>
      <Header dayCount={adaptive.dayCount} daysLeft={adaptive.daysLeft} cutLength={displaySetup.cutLength} phase={adaptive.phase}
        latestWeight={adaptive.latestWeight} goalWeight={adaptive.goalWeight} streak={streaks.logging} buildId={buildId}
        onSettings={() => setSettings(true)} onLogout={DEMO ? null : logout} />
      <TabBar tab={tab} setTab={selectTab} />
      <RecoveryPanel entries={recovery} choose={resolve} retry={compareDraft} />
      {issue && <div role="alert" style={{ ...card(), color: C.red }}>{issue} {saveError && <button style={btn()} onClick={flush}>Retry saves</button>}</div>}
      {historyIssue && <div role="alert" style={{ ...card(), color: C.orange }}>{historyIssue} <button style={btn()} onClick={refreshHistory}>Refresh logs</button></div>}
      {tabError.map(([key, message]) => <div key={key} role="alert" style={{ ...card(), color: C.orange }}>
        {RESOURCE_LABELS[key]} · {message} <button style={btn(false, true)} onClick={() => load(key)}>{key === 'shared_foods' ? 'Retry food library' : `Reload ${RESOURCE_LABELS[key].toLowerCase()}`}</button>
      </div>)}
      {adaptive.inputIssues.length > 0 && <div role="alert" style={{ ...card(), color: C.orange }}>{[...new Set(adaptive.inputIssues)].join(' ')} Correct these entries in Today.</div>}
      {adaptive.excludedWeights.length > 0 && <div role="status" style={{ ...card(), color: C.textSub, fontSize: 12 }}>Check weigh-ins on {adaptive.excludedWeights.join(', ')}. They were excluded from estimates.</div>}
      <ErrorBoundary key={tab}>
        <Suspense fallback={<Spin msg="Loading tab…" />}>
          {tab === 'today' && <>
            <div style={{ padding: '8px 12px' }}><DayNavigation date={viewDate} liveDate={liveDate} onChangeDate={changeDate} /></div>
            {sectionReady ? <TodayTab key={viewDate} log={editorLog} dayPlan={dayPlan} adaptiveTDEE={dayPlan.energy}
              onUseAutomatic={() => saveSetup({ ...setup, manualCalTarget: '' })} onSave={saveLog} setup={displaySetup} allLogs={dayPlan.energy.records}
              targetForLog={targetForLog} mealHistory={mealHistory} onSaveMealHistory={saveMealToHistory} viewDate={viewDate} liveDate={liveDate}
              customFoods={customFoods} onSaveCustomFood={food => save('shared_foods', () => food)} recipes={recipes} streaks={streaks} /> : renderDayStatus}
          </>}
          {tab === 'nutrition' && (sectionReady ? <NutritionTab log={dayPlan.energy.records.find(log => log.date === viewDate) ?? emptyLog(viewDate)}
            dayPlan={dayPlan} allLogs={dayPlan.energy.records} setup={displaySetup} targetForLog={targetForLog} recipes={recipes}
            onSaveRecipes={change => save('recipes', change)} customFoods={customFoods} /> : renderDayStatus)}
          {tab === 'progress' && <ProgressTab resolveTargets={targetForLog} logs={adaptive.records} rawLogs={logs} setup={displaySetup}
            currentBF={adaptive.currentBF} goalWeight={adaptive.goalWeight} currentPlan={currentPlan} cutIntel={cutIntel}
            workoutHistory={workoutHistory} asOfDate={liveDate} onSaveLog={saveLog} onOpenDate={changeProgressDate} />}
          {tab === 'cutiq' && <CutIQTab setup={displaySetup} allLogs={adaptive.records} adaptiveTDEE={adaptive} asOfDate={liveDate}
            cutData={cutIntel} onSaveCutData={update => saveWithReview('cut_intel', update)} />}
        </Suspense>
      </ErrorBoundary>
    </>}
    {workoutOpened && <div hidden={showSettings || tab !== 'workout'}>
      <ErrorBoundary>
        <Suspense fallback={<Spin msg="Loading workouts…" />}>
          <WorkoutTab history={workoutHistory} routines={routines} asOfDate={liveDate}
            visible={!showSettings && tab === 'workout'} ready={resourceReady.workout_history && resourceReady.routines}
            error={resourceErrors.workout_history || resourceErrors.routines}
            onSaveRoutines={change => save('routines', change)} onSaveHistory={change => saveWithReview('workout_history', change)} />
        </Suspense>
      </ErrorBoundary>
    </div>}
  </div>
}
