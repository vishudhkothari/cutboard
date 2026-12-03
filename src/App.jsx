import { useEffect, useState } from 'react'
import { supabase } from './lib/supabase'
import { AccountStoreProvider } from './lib/AccountStore'
import { DEMO, demoSession } from './lib/demo'
import AccountWorkspace from './AccountWorkspace'
import { Spin } from './components/Shell'
import SignIn from './components/SignIn'

export default function App() {
  const [session,setSession]=useState(undefined)
  useEffect(()=>{
    if(DEMO){setSession(demoSession);return}
    let active=true
    supabase.auth.getSession().then(({data,error})=>{if(active)setSession(error?null:data.session)})
      .catch(()=>{if(active)setSession(null)})
    const {data:{subscription}}=supabase.auth.onAuthStateChange((_,next)=>setSession(next))
    return()=>{active=false;subscription.unsubscribe()}
  },[])
  if(session===undefined)return <Spin msg="Loading account..." />
  if(!session)return <SignIn />
  return <AccountStoreProvider key={session.user.id} userId={session.user.id}><AccountWorkspace session={session}/></AccountStoreProvider>
}
