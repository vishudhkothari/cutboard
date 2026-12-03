export const emptyLog = date => ({
  date, weight: null, sleep: null, sleepQuality: null, steps: null, meals: [], notes: '',
})

export function updateLog(logs, date, value) {
  const index = logs.findIndex(log => log.date === date)
  if (index < 0) return value ? [...logs, value].sort(compareDates) : logs
  return value ? logs.map((log, i) => i === index ? value : log) : logs.filter((_, i) => i !== index)
}

export const compareDates = (left, right) => left.date.localeCompare(right.date)
