import { useCallback, useRef, useState } from 'react'
import { sameJSON } from './jsonValue.js'

const DEFAULTS = {
  cut_intel: { strengthReports: [] },
  meal_history: [],
  shared_foods: [],
  recipes: [],
  routines: [],
  workout_history: [],
}

export const RESOURCE_LABELS = {
  cut_intel: 'Cut IQ settings',
  meal_history: 'Meal history',
  shared_foods: 'Shared food library',
  recipes: 'Saved recipes',
  routines: 'Workout routines',
  workout_history: 'Workout history',
}

export function useAccountResources(store, available) {
  const values = useRef(DEFAULTS)
  const loaded = useRef(new Set())
  const reads = useRef(new Map())
  const writes = useRef(new Map())
  const generations = useRef(new Map())
  const [resources, setResources] = useState(DEFAULTS)
  const [errors, setErrors] = useState({})
  const [ready, setReady] = useState({})

  const update = useCallback((key, value) => {
    if (!sameJSON(values.current[key], value)) {
      values.current = { ...values.current, [key]: value }
      setResources(values.current)
    }
  }, [])

  const load = useCallback((key) => {
    if (!available()) return Promise.resolve(false)
    if (reads.current.has(key)) return reads.current.get(key)
    const generation = generations.current.get(key)
    const accept = () => available() && generations.current.get(key) === generation && !writes.current.has(key)
    const read = (async () => {
      try {
        const raw = key === 'shared_foods' ? await store.getSharedFoods() : await store.get(key, { acceptRevision: accept })
        if (!accept()) return false
        const valid = raw == null || (Array.isArray(DEFAULTS[key]) ? Array.isArray(raw) : typeof raw === 'object' && !Array.isArray(raw))
        if (!valid) throw new Error('The saved value has an unsupported format.')
        loaded.current.add(key)
        update(key, raw ?? DEFAULTS[key])
        setReady(previous => previous[key] ? previous : { ...previous, [key]: true })
        setErrors(previous => previous[key] ? { ...previous, [key]: '' } : previous)
        return true
      } catch (error) {
        if (accept()) setErrors(previous => ({ ...previous, [key]: error.message || 'Could not load the saved data.' }))
        return false
      }
    })().finally(() => reads.current.delete(key))
    reads.current.set(key, read)
    return read
  }, [store, available, update])

  const loadAll = useCallback(() => {
    for (const key of Object.keys(DEFAULTS)) load(key)
  }, [load])

  const save = useCallback(async (key, change) => {
    if (!loaded.current.has(key) && !await load(key)) return false
    const previous = writes.current.get(key) ?? Promise.resolve()
    generations.current.set(key, Symbol())
    const next = previous.then(async () => {
      if (!available()) return false
      const value = change(values.current[key])
      let result
      if (key === 'shared_foods') {
        await store.addSharedFood(value)
        update(key, [...values.current[key].filter(food => food.id !== value.id), { ...value, canEdit: true }])
        result = { ok: true }
      } else {
        result = await store.write(key, value)
        if (result.ok && available()) update(key, value)
      }
      if (available()) {
        setErrors(previousErrors => ({
          ...previousErrors,
          [key]: result.ok ? '' : result.kind === 'conflict'
            ? 'The saved version changed on another device. Reload this section and try again.'
            : 'Could not save. Keep your edits and try again.',
        }))
      }
      return result.ok
    }).catch(error => {
      if (available()) setErrors(previousErrors => ({ ...previousErrors, [key]: error.message || 'Could not save.' }))
      return false
    })
    writes.current.set(key, next)
    const saved = await next
    if (writes.current.get(key) === next) writes.current.delete(key)
    return saved
  }, [available, store, load, update])

  const drain = useCallback(() => Promise.all([...writes.current.values()]), [])
  return { resources, errors, ready, load, loadAll, save, drain }
}
