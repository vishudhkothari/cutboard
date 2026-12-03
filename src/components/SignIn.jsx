import { useState } from 'react'
import { supabase } from '../lib/supabase'
import { C, F, btn, card, inp, LBL } from '../lib/theme'

export default function SignIn() {
  const [email, setEmail] = useState('')
  const [password, setPassword] = useState('')
  const [pending, setPending] = useState(false)
  const [error, setError] = useState('')

  async function signIn(event) {
    event.preventDefault()
    if (pending) return
    setPending(true)
    setError('')
    try {
      const { error } = await supabase.auth.signInWithPassword({ email: email.trim(), password })
      if (error) setError(error.message)
    } catch {
      setError('Could not reach the sign-in service. Try again.')
    } finally {
      setPending(false)
    }
  }

  return <main style={{ background: C.bg, minHeight: '100vh', display: 'grid', placeItems: 'center', padding: 24, fontFamily: F.body, color: C.text }}>
    <div style={{ width: '100%', maxWidth: 410 }}>
      <h1 style={{ fontFamily: F.head, fontSize: 36, textAlign: 'center' }}>CUTBOARD</h1>
      <form onSubmit={signIn} style={card({ display: 'grid', gap: 16 })}>
        <label><span style={LBL}>Email</span><input style={inp()} type="email" autoComplete="username" placeholder="you@email.com" value={email} onChange={event => setEmail(event.target.value)} required /></label>
        <label><span style={LBL}>Password</span><input style={inp()} type="password" autoComplete="current-password" value={password} onChange={event => setPassword(event.target.value)} required /></label>
        {error && <div role="alert" style={{ color: C.red }}>{error}</div>}
        <button type="submit" disabled={pending} style={btn(true)}>{pending ? 'Signing in…' : 'Sign In'}</button>
      </form>
    </div>
  </main>
}
