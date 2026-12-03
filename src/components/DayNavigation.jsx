import { useState } from 'react'
import { C, F, RADIUS, SHADOW, btn } from '../lib/theme'
import { DAY_NAMES, fmtDate, localDateStr, shiftDay } from '../lib/calendar'

export default function DayNavigation({ date, liveDate, onChangeDate }) {
  const [open, setOpen] = useState(false)
  const [month, setMonth] = useState(() => new Date(date + 'T12:00:00'))
  const isToday = date === liveDate
  const label = isToday ? 'Today' : date === shiftDay(liveDate, -1) ? 'Yesterday'
    : `${DAY_NAMES[new Date(date + 'T12:00:00').getDay()]}, ${fmtDate(date)}`
  const first = new Date(month.getFullYear(), month.getMonth(), 1, 12)
  const start = shiftDay(localDateStr(first), -first.getDay())

  function choose(next) {
    setOpen(false)
    onChangeDate(next)
  }

  return <div style={{ gridColumn: '1/-1', display: 'flex', alignItems: 'center', justifyContent: 'center', gap: 12, position: 'relative', minHeight: 36 }}>
    <button type="button" title="Previous day" onClick={() => choose(shiftDay(date, -1))} style={btn(false, true)}>‹</button>
    <div style={{ textAlign: 'center', minWidth: 140 }}>
      <button type="button" aria-expanded={open} title="Choose a date" onClick={() => {
        setMonth(new Date(date + 'T12:00:00'))
        setOpen(previous => !previous)
      }} style={{ background: 'none', border: 'none', color: isToday ? C.accent : C.text, fontFamily: F.head, fontWeight: 700, fontSize: 16, cursor: 'pointer', padding: 0 }}>{label}</button>
      {!isToday && <button type="button" onClick={() => choose(liveDate)} style={{ ...btn(false, true), display: 'block', margin: '4px auto 0' }}>↩ Jump to today</button>}
    </div>
    <button type="button" title="Next day" disabled={isToday} onClick={() => choose(shiftDay(date, 1))} style={{ ...btn(false, true), opacity: isToday ? 0.35 : 1 }}>›</button>
    {open && <div style={{ position: 'absolute', top: 'calc(100% + 8px)', zIndex: 30, width: 'min(360px, calc(100vw - 24px))', boxSizing: 'border-box', background: C.surface, border: `1px solid ${C.border}`, borderRadius: RADIUS.inset, padding: 12, boxShadow: SHADOW }}>
      <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', marginBottom: 9 }}>
        <button type="button" aria-label="Previous month" onClick={() => setMonth(new Date(month.getFullYear(), month.getMonth() - 1, 1, 12))} style={btn(false, true)}>‹</button>
        <span style={{ fontFamily: F.head, fontWeight: 700, fontSize: 13 }}>{month.toLocaleDateString('en-IN', { month: 'long', year: 'numeric' })}</span>
        <button type="button" aria-label="Next month" disabled={localDateStr(first).slice(0, 7) >= liveDate.slice(0, 7)} onClick={() => setMonth(new Date(month.getFullYear(), month.getMonth() + 1, 1, 12))} style={btn(false, true)}>›</button>
      </div>
      <div style={{ display: 'grid', gridTemplateColumns: 'repeat(7, minmax(0, 1fr))', gap: 4, textAlign: 'center', fontSize: 12 }}>
        {DAY_NAMES.map(name => <span key={name}>{name.slice(0, 1)}</span>)}
        {Array.from({ length: 42 }, (_, index) => {
          const day = shiftDay(start, index)
          if (day.slice(0, 7) !== localDateStr(first).slice(0, 7)) return <span key={day} aria-hidden="true" />
          return <button key={day} type="button" aria-label={day} aria-pressed={day === date} disabled={day > liveDate}
            onClick={() => choose(day)} style={{ ...btn(day === date, true), minHeight: 34, padding: 2 }}>{Number(day.slice(-2))}</button>
        })}
      </div>
    </div>}
  </div>
}
