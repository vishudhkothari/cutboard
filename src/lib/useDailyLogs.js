import { useCallback, useEffect, useRef, useState } from 'react'
import { compareDates, updateLog } from './dailyLogs.js'
import { sameJSON } from './jsonValue.js'

const keyFor = date => `log:${date}`
const wait = ms => new Promise(resolve => setTimeout(resolve, ms))

export function useDailyLogs(store, drafts, userId) {
  const [logs, setLogs] = useState([])
  const [recovery, setRecovery] = useState([])
  const [historyIssue, setHistoryIssue] = useState('')
  const [saveError, setSaveError] = useState('')
  const pending = useRef(new Map())
  const edits = useRef(new Map())
  const blocked = useRef(new Set())
  const timers = useRef(new Map())
  const writes = useRef(new Map())
  const active = useRef(true)
  const paused = useRef(false)
  const refreshRequest = useRef(0)

  const compareDraft = useCallback(async (draft) => {
    const date = draft.date
    blocked.current.add(date)
    let cloud = null
    let error = ''
    try {
      cloud = await store.get(keyFor(date))
    } catch {
      error = 'The saved day could not be loaded for comparison.'
    }
    if (!active.current || paused.current) return
    setRecovery(previous => [
      ...previous.filter(entry => entry.draft.date !== date),
      { draft: pending.current.get(date) ?? draft, cloud, error },
    ].sort((a, b) => compareDates(a.draft, b.draft)))
  }, [store])

  const loadHistory = useCallback(async ({ initial = false } = {}) => {
    const request = ++refreshRequest.current
    const startEdits = new Map(edits.current)
    const isCurrent = () => active.current && !paused.current && request === refreshRequest.current
    const canRefresh = date => isCurrent() && !pending.current.has(date) && (initial || !blocked.current.has(date)) &&
      startEdits.get(date) === edits.current.get(date)
    const rows = await store.getByPrefix('log:', { acceptRevision: key => canRefresh(key.slice(4)) })
    if (!isCurrent()) return
    const byDate = new Map(rows.map(log => [log.date, log]))
    setLogs(previous => {
      const next = new Map()
      for (const log of rows) if (canRefresh(log.date)) next.set(log.date, log)
      for (const log of previous) if (!canRefresh(log.date)) next.set(log.date, log)
      const sorted = [...next.values()].sort(compareDates)
      return sameJSON(previous, sorted) ? previous : sorted
    })
    if (initial) {
      const outstanding = []
      for (const draft of drafts.list()) {
        const cloud = byDate.get(draft.date)
        if (sameJSON(cloud, draft)) {
          drafts.acknowledge(draft)
        } else {
          blocked.current.add(draft.date)
          outstanding.push({ draft, cloud: cloud ?? null })
        }
      }
      setRecovery(outstanding)
    }
    setHistoryIssue('')
  }, [store, drafts])

  const readDate = useCallback(async (date, isCurrent = () => true) => {
    const version = edits.current.get(date)
    const accept = () => active.current && !paused.current && isCurrent() &&
      version === edits.current.get(date) && !pending.current.has(date) && !blocked.current.has(date)
    const record = await store.get(keyFor(date), { acceptRevision: accept })
    if (record && accept()) setLogs(previous => updateLog(previous, date, record))
  }, [store])

  const persist = useCallback((date) => {
    if (writes.current.has(date)) return writes.current.get(date)
    const task = Promise.resolve().then(async () => {
      let failures = 0
      while (active.current && !paused.current && !blocked.current.has(date)) {
        const payload = pending.current.get(date)
        if (!payload) return true
        const result = await store.write(keyFor(date), payload, userId)
        if (result.ok) {
          drafts.acknowledge(payload)
          if (pending.current.get(date) === payload) pending.current.delete(date)
          if (active.current && pending.current.size === 0) setSaveError('')
          failures = 0
        } else if (result.kind === 'conflict') {
          await compareDraft(payload)
          return false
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
      if (active.current) setSaveError(error.message || 'Could not save your changes.')
      return false
    }).finally(() => writes.current.delete(date))
    writes.current.set(date, task)
    return task
  }, [store, drafts, userId, compareDraft])

  const queue = useCallback((log) => {
    if (paused.current) return
    const date = log.date
    const savedLocally = drafts.put(log)
    if (!active.current) return
    if (!savedLocally) setSaveError('This device could not store a recovery copy. Keep the app open until the cloud save finishes.')
    edits.current.set(date, Symbol())
    pending.current.set(date, log)
    setLogs(previous => updateLog(previous, date, log))
    if (blocked.current.has(date)) {
      setRecovery(previous => previous.map(entry => entry.draft.date === date ? { ...entry, draft: log } : entry))
      return
    }
    clearTimeout(timers.current.get(date))
    timers.current.set(date, setTimeout(() => {
      timers.current.delete(date)
      persist(date)
    }, 600))
  }, [drafts, persist])

  const resolve = useCallback((entry, useDraft) => {
    const { draft, cloud, error } = entry
    if (error) return
    const date = draft.date
    edits.current.set(date, Symbol())
    blocked.current.delete(date)
    pending.current.delete(date)
    setRecovery(previous => previous.filter(item => item.draft.date !== date))
    if (useDraft) {
      queue(draft)
    } else {
      drafts.discard(date)
      setLogs(previous => updateLog(previous, date, cloud))
      if (!pending.current.size) setSaveError('')
    }
  }, [drafts, queue])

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
    blocked.current.clear()
    setRecovery([])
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

  return { logs, recovery, historyIssue, saveError, loadHistory, refreshHistory, readDate, queue, resolve, compareDraft, flush, pause, clear }
}
