import { C, F } from '../lib/theme'
import { sameJSON } from '../lib/jsonValue'

const LABELS = {
  weight: 'Weight (kg)', steps: 'Steps', sleep: 'Sleep (hrs)', sleepQuality: 'Sleep quality',
  meals: 'Meals', foodComplete: 'Explicit zero intake', notes: 'Notes',
  measurements: 'Measurements', zone2Sessions: 'Zone 2 sessions',
}
const display = value => value == null || value === '' ? '—' : typeof value === 'object' ? JSON.stringify(value) : String(value)

export function Comparison({ rows, left, right }) {
  return <div style={{ overflowX: 'auto', margin: '10px 0' }}>
    <table style={{ width: '100%', textAlign: 'left', color: C.text, fontFamily: F.body, fontSize: 12, borderCollapse: 'collapse' }}>
      <thead><tr><th scope="col">Field</th><th scope="col">{left}</th><th scope="col">{right}</th></tr></thead>
      <tbody>{rows.map(({ key, label, original, imported }) => <tr key={key}>
        <th scope="row" style={{ verticalAlign: 'top', padding: '6px 8px 6px 0' }}>{label}</th>
        <td style={{ verticalAlign: 'top', padding: '6px 8px 6px 0', overflowWrap: 'anywhere' }}>{display(original)}</td>
        <td style={{ verticalAlign: 'top', padding: '6px 0', overflowWrap: 'anywhere' }}>{display(imported)}</td>
      </tr>)}</tbody>
    </table>
  </div>
}

export default function RecordComparison({ original, imported, left = 'Original', right = 'Imported' }) {
  const rows = Object.entries(LABELS).flatMap(([key, label]) => {
    const before = original?.[key] ?? null
    const after = imported?.[key] ?? null
    return sameJSON(before, after) ? [] : [{ key, label, original: before, imported: after }]
  })
  if (!rows.length) return <p style={{ color: C.text }}>The listed facts match. Saved target or record metadata differs.</p>
  return <Comparison rows={rows} left={left} right={right} />
}
