import { supabase } from './supabase'
import { DEMO, demoStore } from './demo'
import { createAccountStorage } from './accountStorage.js'

export function createAccountStore(userId) {
  if (!userId) throw new Error('An authenticated account is required.')
  return DEMO ? demoStore : createAccountStorage(supabase, userId)
}
