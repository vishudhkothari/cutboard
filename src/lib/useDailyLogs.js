import { useCallback, useEffect, useRef, useState } from 'react'
import { compareDates, updateLog } from './dailyLogs.js'
import { sameJSON } from './jsonValue.js'

const keyFor = date => `log:${date}`
const wait = ms => new Promise(resolve => setTimeout(resolve, ms))

export function useDailyLogs(store, drafts, userId) {
  const [logs, setLogs] = useState([])
  const [historyIssue, setHistoryIssue] = useState('')
  const [saveError, setSaveError] = useState('')
  const pending = useRef(new Map())
  const edits = useRef(new Map())
  const conflicts = useRef(new Set())
  const timers = useRef(new Map())
  const writes = useRef(new Map())
  const active = useRef(true)
  const paused = useRef(false)
  const refreshRequest = useRef(0)

  const loadHistory = useCallback(async ({ initial = false } = {}) => {
    const request = ++refreshRequest.current
    const startEdits = new Map(edits.current)
    const isCurrent = () => active.current && !paused.current && request === refreshRequest.current
    const canRefresh = date => isCurrent() && !pending.current.has(date) &&
      startEdits.get(date) === edits.current.get(date)
    const rows = await store.getByPrefix('log:', { acceptRevision: key => canRefresh(key.slice(4)) })
    if (!isCurrent()) return
    setLogs(previous => {
      const next = new Map()
      for (const log of rows) if (canRefresh(log.date)) next.set(log.date, log)
      for (const log of previous) if (!canRefresh(log.date)) next.set(log.date, log)
      const sorted = [...next.values()].sort(compareDates)
      return sameJSON(previous, sorted) ? previous : sorted
    })
    if (initial) {
      const byDate = new Map(rows.map(log => [log.date, log]))
      for (const draft of drafts.list()) {
        if (canRefresh(draft.date) && sameJSON(byDate.get(draft.date), draft)) drafts.acknowledge(draft)
      }
    }
    setHistoryIssue('')
  }, [store, drafts])

  const readDate = useCallback(async (date, isCurrent = () => true) => {
    const version = edits.current.get(date)
    const accept = () => active.current && !paused.current && isCurrent() &&
      version === edits.current.get(date) && !pending.current.has(date)
    const record = await store.get(keyFor(date), { acceptRevision: accept })
    if (record && accept()) setLogs(previous => updateLog(previous, date, record))
  }, [store])

  const persist = useCallback((date) => {
    if (writes.current.has(date)) return writes.current.get(date)
    const task = Promise.resolve().then(async () => {
      let failures = 0
      while (active.current && !paused.current) {
        const payload = pending.current.get(date)
        if (!payload) return true

        if (conflicts.current.has(date)) {
          const acceptRevision = () => active.current && !paused.current && conflicts.current.has(date)
          const cloud = await store.get(keyFor(date), { acceptRevision })
          if (!acceptRevision()) return false
          drafts.acknowledge(pending.current.get(date))
          conflicts.current.delete(date)
          pending.current.delete(date)
          edits.current.set(date, Symbol())
          setLogs(previous => updateLog(previous, date, cloud))
          if (pending.current.size === 0) setSaveError('')
          return true
        }

        const result = await store.write(keyFor(date), payload, userId)
        if (result.ok) {
          drafts.acknowledge(payload)
          if (pending.current.get(date) === payload) pending.current.delete(date)
          if (active.current && pending.current.size === 0) setSaveError('')
          failures = 0
        } else if (result.kind === 'conflict') {
          // Retry the cloud read if it fails, using the saved record as the next editing base.
          conflicts.current.add(date)
        } else if (result.kind === 'account') {
          return false
        } else {
          failures++
          if (failures >= 4) {
            if (active.current) setSaveError('Your latest edits could not be saved. Retry saves when the connection is available.')
            return false
          }
          await wait(500 * failures)
        }
      }
      return false
    }).catch((error) => {
      if (active.current) setSaveError(conflicts.current.has(date)
        ? 'Could not load the saved day.'
        : error.message || 'Could not save your changes.')
      return false
    }).finally(() => writes.current.delete(date))
    writes.current.set(date, task)
    return task
  }, [store, drafts, userId])

  const queue = useCallback((log) => {
    if (paused.current) return
    const date = log.date
    const savedLocally = drafts.put(log)
    if (!active.current) return
    if (!savedLocally) setSaveError('This device could not store a recovery copy. Keep the app open until the cloud save finishes.')
    edits.current.set(date, Symbol())
    pending.current.set(date, log)
    setLogs(previous => updateLog(previous, date, log))
    clearTimeout(timers.current.get(date))
    timers.current.set(date, setTimeout(() => {
      timers.current.delete(date)
      persist(date)
    }, 600))
  }, [drafts, persist])

  const flush = useCallback(async () => {
    if (paused.current) return false
    for (const timer of timers.current.values()) clearTimeout(timer)
    timers.current.clear()
    await Promise.all([...pending.current.keys()].map(persist))
    return [...pending.current.values()].every(log => drafts.contains(log))
  }, [drafts, persist])

  const cancelQueued = useCallback(() => {
    refreshRequest.current++
    for (const timer of timers.current.values()) clearTimeout(timer)
    timers.current.clear()
  }, [])

  const pause = useCallback((value) => {
    paused.current = value
    if (value) cancelQueued()
  }, [cancelQueued])

  const clear = useCallback(() => {
    for (const draft of drafts.list()) drafts.discard(draft.date)
    pending.current.clear()
    edits.current.clear()
    conflicts.current.clear()
    setLogs([])
    setSaveError('')
  }, [drafts])

  const refreshHistory = useCallback(() => {
    if (!active.current || paused.current) return
    loadHistory().catch(error => {
      if (active.current) setHistoryIssue(error.message || 'Could not refresh daily logs.')
    })
  }, [loadHistory])

  useEffect(() => {
    active.current = true
    const onHidden = () => { if (document.visibilityState === 'hidden') flush() }
    window.addEventListener('pagehide', flush)
    document.addEventListener('visibilitychange', onHidden)
    return () => {
      active.current = false
      cancelQueued()
      window.removeEventListener('pagehide', flush)
      document.removeEventListener('visibilitychange', onHidden)
    }
  }, [flush, cancelQueued])

  return { logs, historyIssue, saveError, loadHistory, refreshHistory, readDate, queue, flush, pause, clear }
}
