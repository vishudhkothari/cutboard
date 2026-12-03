export const LEGACY_TIME_ZONE = 'Asia/Kolkata'
export const DAY_NAMES = ['Sun', 'Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat']

const dateFormatters = new Map()

export function isTimeZone(value) {
  if (typeof value !== 'string' || !value || /^[+-]/.test(value)) return false
  try {
    new Intl.DateTimeFormat('en', { timeZone: value })
    return true
  } catch {
    return false
  }
}

export function accountTimeZone(profile) {
  return isTimeZone(profile?.timeZone) ? profile.timeZone : LEGACY_TIME_ZONE
}

export function localDateStr(date = new Date()) {
  const year = String(date.getFullYear()).padStart(4, '0')
  const month = String(date.getMonth() + 1).padStart(2, '0')
  const day = String(date.getDate()).padStart(2, '0')
  return `${year}-${month}-${day}`
}

export function today(timeZone, now = new Date()) {
  if (!timeZone) return localDateStr(now)
  if (!dateFormatters.has(timeZone)) {
    dateFormatters.set(timeZone, new Intl.DateTimeFormat('en-CA', {
      timeZone, year: 'numeric', month: '2-digit', day: '2-digit',
    }))
  }
  const { year, month, day } = Object.fromEntries(
    dateFormatters.get(timeZone).formatToParts(now).map(part => [part.type, part.value]),
  )
  return `${year.padStart(4, '0')}-${month}-${day}`
}

const timestamp = date => Date.parse(`${date}T12:00:00Z`)
export const daySpan = (from, to) => Math.round((timestamp(to) - timestamp(from)) / 86400000)
export const shiftDay = (day, offset) => new Date(timestamp(day) + offset * 86400000).toISOString().slice(0, 10)
export const fmtDate = day => new Date(`${day}T12:00:00`).toLocaleDateString('en-IN', { day: '2-digit', month: 'short' })
