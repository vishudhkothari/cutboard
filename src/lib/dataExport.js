import { completeFood } from './modelInputs.js'

function download(content, filename, type) {
  const link = document.createElement('a')
  const url = URL.createObjectURL(new Blob([content], { type }))
  link.href = url
  link.download = filename
  link.click()
  setTimeout(() => URL.revokeObjectURL(url), 1000)
}

function csvCell(value) {
  const cell = typeof value === 'string' && /^[\s]*[=+\-@]/.test(value) ? "'" + value : String(value ?? '')
  return '"' + cell.replaceAll('"', '""') + '"'
}

export function downloadLogCSV(logs, date) {
  const rows = [['date', 'weight_kg', 'sleep_h', 'steps', 'food_complete', 'cals', 'protein_g', 'carbs_g', 'fat_g', 'fiber_g', 'meals']]
  for (const log of logs) {
    const meals = Array.isArray(log.meals) ? log.meals : []
    const sum = key => Math.round(meals.reduce((total, meal) => total + (Number(meal?.[key]) || 0), 0) * 10) / 10
    rows.push([log.date, log.weight, log.sleep, log.steps, completeFood(log) ? 1 : 0,
      Math.round(sum('cals')), sum('protein'), sum('carbs'), sum('fat'), sum('fiber'), meals.map(meal => meal?.name).join('; ')])
  }
  download(rows.map(row => row.map(csvCell).join(',')).join('\n'), `cutboard_logs_${date}.csv`, 'text/csv')
}

export function downloadBackup(data, date) {
  const content = { exportedAt: new Date().toISOString(), ...data }
  download(JSON.stringify(content, null, 2), `cutboard_backup_${date}.json`, 'application/json')
}
