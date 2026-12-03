import { C, F, btn, buzz, useIsMobile } from '../lib/theme'
import { Icon } from '../lib/icons'

export function Header({ dayCount, daysLeft, cutLength = 60, phase = 'cut', latestWeight, goalWeight, streak = 0, buildId, onSettings, onLogout }) {
  const mobile = useIsMobile()
  const pct    = Math.min((dayCount / cutLength) * 100, 100)
  return (
    <div style={{ borderBottom: `1px solid ${C.borderSoft}`, background: 'rgba(7,8,9,0.85)', backdropFilter: 'blur(12px)', WebkitBackdropFilter: 'blur(12px)', position: 'sticky', top: 0, zIndex: 50 }}>
      <div style={{ display: 'flex', alignItems: 'center', gap: mobile ? 12 : 18, padding: mobile ? '12px 16px' : '13px 22px' }}>
        <div style={{ display: 'flex', alignItems: 'center', gap: 8, flexShrink: 0 }}>
          <div style={{ width: 9, height: 9, borderRadius: '50%', background: C.accent, boxShadow: `0 0 10px ${C.accent}` }} />
          <div title={`Build ${buildId}`} style={{ fontFamily: F.head, fontWeight: 800, fontSize: mobile ? 15 : 19, color: C.text, letterSpacing: '-0.02em' }}>CUTBOARD</div>
        </div>
        <div style={{ flex: 1, minWidth: 0 }}>
          <div style={{ height: 5, background: C.borderSoft, borderRadius: 3, overflow: 'hidden' }}>
            <div style={{ height: '100%', width: `${pct}%`, background: `linear-gradient(90deg, ${C.accentDim}, ${C.accent})`, borderRadius: 3, boxShadow: `0 0 8px ${C.accent}66`, transition: 'width 0.6s' }} />
          </div>
          <div style={{ display: 'flex', justifyContent: 'space-between', flexWrap: 'wrap', gap: '2px 8px', marginTop: 5, fontSize: 10, color: C.textSub, fontFamily: F.mono, letterSpacing: '0.02em' }}>
            <span>{phase === 'maintenance' ? (mobile ? `DAY ${dayCount} · MAINT` : `DAY ${dayCount} · MAINTENANCE`) : `DAY ${dayCount} / ${cutLength}`}</span>
            <span>{phase === 'maintenance' ? (mobile ? 'DONE ✓' : 'CUT DONE ✓') : (mobile ? `${daysLeft}D` : `${daysLeft}D LEFT`)}</span>
          </div>
        </div>
        {!mobile && streak >= 2 && (
          <div title={`${streak}-day logging streak`} style={{ display:'inline-flex', alignItems:'center', gap:5, fontFamily: F.mono, fontSize: 12, color: C.orange, flexShrink: 0, background: 'rgba(240,150,77,0.08)', padding: '6px 11px', borderRadius: 10, border: '1px solid rgba(240,150,77,0.25)' }}>
            <Icon name="flame" size={13} color={C.orange} />{streak}
          </div>
        )}
        {!mobile && latestWeight && (
          <div style={{ fontFamily: F.mono, fontSize: 12, color: C.textSub, flexShrink: 0, background: 'rgba(255,255,255,0.03)', padding: '6px 12px', borderRadius: 10, border: `1px solid ${C.borderSoft}` }}>
            <span style={{ color: C.text }}>{latestWeight}kg</span>
            <span style={{ margin: '0 8px', color: C.textFaint }}>→</span>
            <span style={{ color: C.accent }}>{goalWeight?.toFixed(1)}kg</span>
          </div>
        )}
        <button aria-label="Settings" style={{ ...btn(false, true), padding: mobile ? '7px 11px' : '7px 14px', display:'inline-flex', alignItems:'center', gap:7 }} onClick={onSettings}>
          <Icon name="gear" size={16} />{!mobile && ' Settings'}
        </button>
        {onLogout && <button aria-label="Sign Out" style={{ ...btn(false, true), padding: mobile ? '7px 11px' : '7px 14px', color: C.textSub, display:'inline-flex', alignItems:'center', gap:7 }} onClick={onLogout}>
          {mobile ? <Icon name="arrowRight" size={16} color={C.textSub} /> : 'Sign Out'}
        </button>}
      </div>
      {mobile && (latestWeight || streak >= 2) && (
        <div style={{ display: 'flex', justifyContent: 'center', alignItems: 'center', paddingBottom: 10, fontFamily: F.mono, fontSize: 12, color: C.textSub }}>
          {latestWeight && (<>
            <span style={{ color: C.text }}>{latestWeight}kg</span>
            <span style={{ margin: '0 6px', color: C.textFaint }}>→</span>
            <span style={{ color: C.accent }}>{goalWeight?.toFixed(1)}kg</span>
            <span style={{ marginLeft: 8, color: C.textFaint }}>goal</span>
          </>)}
          {streak >= 2 && <span style={{ display:'inline-flex', alignItems:'center', gap:4, marginLeft: latestWeight ? 12 : 0, color: C.orange }}><Icon name="flame" size={12} color={C.orange} />{streak}d</span>}
        </div>
      )}
    </div>
  )
}

const TABS = [
  {id:'today',     label:'Today',     icon:'clipboard'},
  {id:'nutrition', label:'Nutrition', icon:'apple'},
  {id:'progress',  label:'Progress',  icon:'chart'},
  {id:'cutiq',     label:'Cut IQ',    icon:'target'},
  {id:'workout',   label:'Workout',   icon:'dumbbell'},
]
export function TabBar({ tab, setTab }) {
  const mobile = useIsMobile()
  if (mobile) {
    // Fixed BOTTOM nav — thumb-reach territory. The app root pads its
    // content bottom so nothing hides behind this bar.
    return (
      <nav aria-label="Cutboard tabs" style={{ position: 'fixed', bottom: 0, left: 0, right: 0, zIndex: 100,
        background: 'rgba(10,10,13,0.92)', backdropFilter: 'blur(18px)', WebkitBackdropFilter: 'blur(18px)',
        borderTop: `1px solid ${C.borderSoft}`, display: 'flex',
        padding: '6px 2px calc(8px + env(safe-area-inset-bottom, 0px))' }}>
        {TABS.map(t => {
          const active = tab === t.id
          return (
            <button key={t.id} aria-current={active ? 'page' : undefined} onClick={() => { setTab(t.id); buzz(8) }}
              style={{ flex: 1, background: 'none', border: 'none', cursor: 'pointer', fontFamily: F.body,
                display: 'flex', flexDirection: 'column', alignItems: 'center', gap: 2, padding: '5px 0 3px',
                color: active ? C.accent : C.textSub, transition: 'color 0.18s', position: 'relative' }}>
              <span style={{ position: 'absolute', top: -7, width: 18, height: 3, borderRadius: 2,
                background: active ? `linear-gradient(90deg, ${C.accentDim}, ${C.accent})` : 'transparent',
                boxShadow: active ? `0 0 8px ${C.accent}` : 'none', transition: 'all 0.2s' }} />
              <Icon name={t.icon} size={21}
                color={active ? C.accent : C.textSub}
                style={{ filter: active ? `drop-shadow(0 0 7px ${C.accent}77)` : 'none', transform: active ? 'translateY(-1px)' : 'none', transition:'all 0.18s' }} />
              <span style={{ fontSize: 10.5, fontWeight: active ? 700 : 500, letterSpacing: '0.04em' }}>{t.label}</span>
            </button>
          )
        })}
      </nav>
    )
  }
  return (
    <nav aria-label="Cutboard tabs" style={{ display: 'flex', gap: 6, padding: '12px 22px', borderBottom: `1px solid ${C.borderSoft}` }}>
      {TABS.map(t => (
        <button key={t.id} aria-current={tab === t.id ? 'page' : undefined} style={{ ...btn(tab === t.id, true), borderRadius: 11, display:'inline-flex', alignItems:'center', gap:7 }} onClick={() => setTab(t.id)}>
          <Icon name={t.icon} size={15} /> {t.label}
        </button>
      ))}
    </nav>
  )
}

/* Skeleton loading screen — shimmering card placeholders instead of text */
const skel = (h, x = {}) => ({
  height: h, borderRadius: 16,
  background: `linear-gradient(100deg, ${C.surface} 38%, ${C.surfaceAlt} 50%, ${C.surface} 62%)`,
  backgroundSize: '220% 100%', animation: 'shimmer 1.4s ease-in-out infinite', ...x,
})
export const Spin = ({ msg }) => (
  <div style={{ background: C.bg, minHeight: '100vh', fontFamily: F.body }}>
    <div style={{ padding: '14px 18px', borderBottom: `1px solid ${C.borderSoft}`, display: 'flex', gap: 14, alignItems: 'center' }}>
      <div style={skel(34, { width: 130, borderRadius: 10 })} />
      <div style={skel(8, { flex: 1, borderRadius: 4 })} />
    </div>
    <div style={{ padding: 16, maxWidth: 980, margin: '0 auto', display: 'grid', gap: 12 }}>
      <div style={skel(96)} />
      <div style={skel(190)} />
      <div style={{ display: 'grid', gridTemplateColumns: '1fr 1fr', gap: 12 }}>
        <div style={skel(140)} /><div style={skel(140)} />
      </div>
      <div style={skel(120)} />
    </div>
    <div style={{ textAlign: 'center', color: C.textFaint, fontFamily: F.mono, fontSize: 11, marginTop: 6 }}>{msg}</div>
  </div>
)
