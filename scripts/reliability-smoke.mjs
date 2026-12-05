import assert from 'node:assert/strict'
import { chromium } from 'playwright'
import { fmtDate, shiftDay } from '../src/lib/calendar.js'

const origin = new URL(process.env.TEST_URL || 'http://127.0.0.1:5174').origin
const date = '2026-12-03'
const yesterday = '2026-12-02'
const primary = 'a1111111-1111-4111-8111-111111111111'
const secondary = 'b2222222-2222-4222-8222-222222222222'
const expires = Math.floor(Date.parse('2027-01-01') / 1000)
const profile = {
  name: 'Fixture profile', age: 30, sex: 'male', height: 180, activity: 'mod', timeZone: 'Asia/Kolkata',
  startDate: '2026-11-01', startWeight: 85, goalWeight: 79, cutLength: 77, stepGoal: 10000,
  manualCalTarget: 2000, modelVersion: 8,
}
const log = { date, steps: 12000, weight: 85, sleep: 8, meals: [{ name: 'Fixture meal', cals: 450, protein: 25, carbs: 50, fat: 10, fiber: 5 }] }
const browser = await chromium.launch({ channel: process.env.BROWSER_CHANNEL || 'msedge', headless: true })
const errors = []

function deferred() {
  let resolve
  const promise = new Promise(done => { resolve = done })
  return { promise, resolve }
}

async function fixture(options = {}) {
  const context = await browser.newContext({
    serviceWorkers: 'block', timezoneId: options.zone || 'Asia/Kolkata', viewport: { width: 1000, height: 900 },
  })
  const id = options.id ?? primary
  const user = { id, email: id[0] + '@example.com', aud: 'authenticated', role: 'authenticated' }
  const token = ['eyJhbGciOiJIUzI1NiJ9', Buffer.from(JSON.stringify({ sub: id, exp: expires })).toString('base64url'), 'fixture'].join('.')
  const rows = new Map()
  const writes = []
  const flags = { photos: false, foods: false, recipeWrite: false, foodWrite: false, ...options.flags }
  const save = (key, value, updated_at = '2026-11-10T10:00:00.000Z') => rows.set(key, { key, value, updated_at, user_id: id })
  save('setup', { ...profile, ...options.profile })
  for (const entry of options.logs ?? [log]) save('log:' + entry.date, structuredClone(entry))
  save('recipes', [{ id: 'recipe-retained', name: 'Saved recipe', items: [], perServing: { cals: 200, protein: 10 } }])
  const entered = deferred()
  const release = deferred()
  let held = !!options.delayDay

  await context.route('**/*', async route => {
    const request = route.request()
    const url = new URL(request.url())
    const method = request.method()
    if (url.origin === origin) return route.continue()
    if (url.hostname !== 'cutiq-test.invalid') return route.abort()
    const reply = (body, status = 200) => route.fulfill({
      status, contentType: 'application/json', headers: { 'Access-Control-Allow-Origin': '*' }, body: JSON.stringify(body),
    })
    if (method === 'OPTIONS') return reply({})
    if (url.pathname.endsWith('/auth/v1/token')) {
      assert.equal(request.postDataJSON().email, user.email)
      return reply({ access_token: token, refresh_token: 'fixture', expires_at: expires, expires_in: 3600, token_type: 'bearer', user })
    }
    assert.equal(request.headers().authorization, 'Bearer ' + token)
    if (url.pathname.endsWith('/auth/v1/user')) return reply(user)
    if (url.pathname.endsWith('/auth/v1/logout')) {
      assert.equal(url.searchParams.get('scope'), 'local')
      return reply({})
    }
    if (url.pathname.endsWith('/shared_foods')) {
      if (method === 'POST') return flags.foodWrite ? reply({ message: 'Fixture food save failed' }, 403) : reply(null, 201)
      return flags.foods ? reply({ message: 'Fixture food library unavailable' }, 403) : reply([])
    }
    if (url.pathname.includes('/storage/v1/object/list/')) {
      assert.equal(request.postDataJSON().prefix, id)
      return flags.photos ? reply({ message: 'Fixture photos unavailable' }, 403) : reply([])
    }
    if (!url.pathname.endsWith('/user_data')) return route.abort()
    const filters = url.searchParams.getAll('key')
    const exact = filters.find(value => value.startsWith('eq.'))?.slice(3)
    if (method !== 'POST') assert.equal(url.searchParams.get('user_id'), 'eq.' + id)
    if (method === 'GET') {
      if (held && exact === 'log:' + yesterday) {
        held = false
        entered.resolve()
        await release.promise
        return reply({ message: 'Fixture selected day did not load' }, 403)
      }
      const selected = filters.some(value => value.startsWith('like.'))
        ? [...rows.values()].filter(row => row.key.startsWith('log:')) : rows.has(exact) ? [rows.get(exact)] : []
      return reply(request.headers().accept?.includes('vnd.pgrst.object') ? selected[0] ?? null : selected)
    }
    if (method === 'PATCH') {
      const row = rows.get(exact)
      if (exact === 'recipes' && flags.recipeWrite) return reply({ message: 'Fixture recipe save failed' }, 403)
      if (!row || url.searchParams.get('updated_at') !== 'eq.' + row.updated_at) return reply(null)
      const payload = request.postDataJSON()
      save(exact, payload.value, payload.updated_at)
      writes.push(exact)
      return reply({ key: exact })
    }
    if (method === 'POST') {
      const payload = request.postDataJSON()
      assert.equal(payload.user_id, id)
      if (rows.has(payload.key)) return reply({ code: '23505', message: 'Fixture duplicate' }, 409)
      save(payload.key, payload.value, payload.updated_at)
      writes.push(payload.key)
      return reply(null, 201)
    }
    if (method === 'DELETE') {
      assert.ok(filters.includes('neq.recipes'))
      for (const key of rows.keys()) if (!filters.includes('neq.' + key)) rows.delete(key)
      return reply(null)
    }
    return route.abort()
  })

  if (options.draft || options.corruptDemo) {
    await context.addInitScript(({ draft, userId, corruptDemo }) => {
      if (draft) {
        const { date, ...other } = draft
        localStorage.setItem('cutboard:draft:v1:' + userId + ':' + date, JSON.stringify({ ...other, date }))
      }
      if (corruptDemo) localStorage.setItem('cutboard:demo:v3', '{')
    }, { draft: options.draft ?? null, userId: id, corruptDemo: options.corruptDemo })
  }
  const page = await context.newPage()
  page.setDefaultTimeout(10000)
  page.on('pageerror', error => errors.push(error.message))
  await page.clock.setFixedTime(new Date(options.now ?? '2026-12-03T00:30:00Z'))
  await page.goto(origin)
  await page.getByPlaceholder('you@email.com').fill(user.email)
  await page.locator('input[type="password"]').fill('fixture-password')
  await page.getByRole('button', { name: 'Sign In', exact: true }).click()
  return { context, page, flags, rows, save, writes, entered, release, id }
}

const button = (page, name) => page.getByRole('button', { name, exact: true }).first()
const weight = page => page.getByLabel('Weight', { exact: true })
const recovery = page => page.getByRole('heading', { name: 'Unsynced edits remain on this device' })
async function until(predicate) {
  for (let i = 0; i < 160; i++) {
    if (predicate()) return
    await new Promise(resolve => setTimeout(resolve, 50))
  }
  throw new Error('Expected fixture write did not complete.')
}

async function check(description, options, run) {
  const state = await fixture(options)
  try {
    await weight(state.page).waitFor()
    await run(state)
    console.log('PASS ' + description)
  } finally {
    state.release.resolve()
    await state.context.close()
  }
}

try {
  for (const [id, zone] of [[primary, 'Asia/Kolkata'], [secondary, 'America/Los_Angeles']]) {
    await check('equal account inputs use the saved logging day and show 2080 kcal', { id, zone, corruptDemo: true }, async ({ page }) => {
      await page.getByText('of 2080 kcal', { exact: true }).waitFor()
      assert.equal(await weight(page).inputValue(), '85')
    })
  }

  const cutStart = shiftDay(date, -23)
  const fastLossLogs = Array.from({ length: 24 }, (_, i) => ({
    date: shiftDay(cutStart, i), weight: 85 - i * .12, steps: 12000, meals: [{ name: 'Daily total', cals: 2150 }],
  }))
  await check('Cut IQ projects fast loss from the same trend shown in the chart', {
    profile: { startDate: cutStart, manualCalTarget: 2200 }, logs: fastLossLogs,
  }, async ({ page, writes }) => {
    await button(page, 'Cut IQ').click()
    const estimate = page.getByText('Projected to hit 79 kg', { exact: true }).locator('..')
    await estimate.getByText(`${fmtDate(shiftDay(date, 30))} · in 4.3 weeks`, { exact: true }).waitFor()
    await estimate.getByText('Overall loss of 0.84 kg/week across this cut', { exact: true }).waitFor()
    await page.getByText('Recent loss is above the planning ceiling', { exact: true }).waitFor()
    await estimate.getByText('Current trend', { exact: true }).locator('..').getByText('82.6 kg', { exact: true }).waitFor()

    const grid = page.locator('.recharts-cartesian-grid')
    await grid.scrollIntoViewIfNeeded()
    const area = await grid.boundingBox()
    assert.ok(area, 'The trend plot is visible')
    await page.mouse.move(area.x + area.width - 2, area.y + area.height / 2)
    const tooltip = page.locator('.recharts-tooltip-wrapper')
    await tooltip.getByText(fmtDate(date), { exact: true }).waitFor()
    await tooltip.locator('.recharts-tooltip-item').filter({ hasText: 'Trend' }).getByText('82.6 kg', { exact: true }).waitFor()
    await tooltip.locator('.recharts-tooltip-item').filter({ hasText: 'Scale' }).getByText('82.24', { exact: true }).waitFor()
    assert.deepEqual(writes, [])
  })

  const plateauStart = shiftDay(date, -77)
  const plateauLogs = Array.from({ length: 78 }, (_, i) => ({
    date: shiftDay(plateauStart, i), weight: 85 - Math.min(Math.ceil(i / 7), 10) * .5,
  }))
  await check('Cut IQ keeps an overall goal date after one flat week', {
    profile: { startDate: plateauStart, goalWeight: 76, cutLength: 150 }, logs: plateauLogs,
  }, async ({ page, writes }) => {
    await button(page, 'Cut IQ').click()
    const estimate = page.getByText('Projected to hit 76 kg', { exact: true }).locator('..')
    await estimate.getByText(`${fmtDate(shiftDay(date, 63))} · in 8.9 weeks`, { exact: true }).waitFor()
    await estimate.getByText('Overall loss of 0.45 kg/week across this cut', { exact: true }).waitFor()
    await page.getByText('Recent weight loss has slowed', { exact: true }).waitFor()
    await page.getByText('Recent pace', { exact: true }).locator('..').getByText('0 kg/wk', { exact: true }).waitFor()
    await page.getByText('At your overall pace, the goal date is within the deadline.', { exact: true }).waitFor()
    assert.deepEqual(writes, [])
  })

  await check('a delayed or failed date request cannot expose or write another day', { delayDay: true }, async ({ page, rows, entered, release, writes }) => {
    await button(page, '‹').click()
    await entered.promise
    await page.getByText('Loading the selected day…').waitFor()
    assert.equal(await weight(page).count(), 0)
    release.resolve()
    await page.getByRole('alert').filter({ hasText: 'Fixture selected day did not load' }).waitFor()
    assert.equal(await weight(page).count(), 0)
    await button(page, 'Retry this day').click()
    await weight(page).fill('82')
    page.once('dialog', dialog => dialog.accept())
    await weight(page).press('Enter')
    await until(() => rows.get('log:' + yesterday)?.value.weight === 82)
    assert.equal(rows.get('log:' + date).value.weight, 85)
    assert.deepEqual(writes, ['log:' + yesterday])
  })

  const reviewStart = shiftDay(date, -13)
  const issuedTarget = { source: 'captured', modelVersion: 8, eatTarget: 2000, effMaint: 2500, phase: 'cut', isManual: true }
  const reviewLogs = Array.from({ length: 14 }, (_, i) => ({
    date: shiftDay(reviewStart, i), weight: (85 - i * .07).toFixed(2), steps: 10000,
    meals: [{ name: 'Daily total', cals: 2000 }],
    ...(i === 12 ? { planSnapshot: issuedTarget } : {}),
  }))
  await check('past corrections require approval and update TDEE and the forecast', {
    profile: { startDate: reviewStart }, logs: reviewLogs,
  }, async ({ page, rows, writes }) => {
    const pastKey = 'log:' + yesterday
    const prompts = []
    let approve = false
    page.on('dialog', async dialog => {
      prompts.push(dialog.message())
      await (approve ? dialog.accept() : dialog.dismiss())
    })
    const showEstimate = async (maintenance, intake) => {
      await page.getByText('Target details', { exact: true }).click()
      await page.getByText(`Last accepted observation: ${maintenance} kcal maintenance, ${intake} kcal average intake, window ending 03 Dec 2026.`, { exact: true }).waitFor()
    }

    await showEstimate(2539, 2000)
    await button(page, '‹').click()
    await page.waitForFunction(() => document.querySelector('input[aria-label="Weight"]')?.value === '84.16')
    await weight(page).fill('83.86')
    await page.waitForTimeout(650)
    assert.deepEqual(prompts, [], 'Typing into a past-day field leaves confirmation until commit')
    await weight(page).press('Enter')
    assert.equal(await weight(page).inputValue(), '84.16')
    assert.match(prompts[0], /02 Dec 2026.*TDEE and other calculations/)
    assert.deepEqual(writes, [])
    assert.equal(rows.get(pastKey).value.weight, '84.16')

    approve = true
    await weight(page).fill('83.86')
    await weight(page).press('Enter')
    await until(() => rows.get(pastKey).value.weight === 83.86)
    await button(page, '+ Add Meal').click()
    await page.getByRole('textbox', { name: 'Food / Meal', exact: true }).fill('Missed snack')
    await page.getByLabel('Calories', { exact: true }).fill('350')
    await button(page, 'Add').click()
    await until(() => rows.get(pastKey).value.meals.some(meal => meal.name === 'Missed snack'))
    assert.equal(prompts.length, 3)
    assert.deepEqual(rows.get(pastKey).value.planSnapshot, issuedTarget)
    assert.deepEqual(writes.filter(key => key.startsWith('log:')), [pastKey, pastKey])

    await page.getByRole('button', { name: /Jump to today/ }).click()
    await showEstimate(2605, 2027)
    await button(page, 'Cut IQ').click()
    await page.getByText('Overall loss of 0.53 kg/week across this cut', { exact: true }).waitFor()
    await page.reload()
    await weight(page).waitFor()
    await showEstimate(2605, 2027)
    assert.equal(prompts.length, 3)
  })

  await check('undo restores the meal and keeps a newer weigh-in', {}, async ({ page, rows }) => {
    await page.getByRole('button', { name: /1 item.*450 kcal/ }).click()
    await button(page, 'Remove Fixture meal').click()
    await weight(page).fill('84')
    await weight(page).press('Enter')
    await button(page, 'UNDO').click()
    await until(() => rows.get('log:' + date).value.weight === 84 && rows.get('log:' + date).value.meals.length === 1)
  })

  await check('identical JSON in a different key order clears the recovery copy', { draft: log }, async ({ page, id }) => {
    assert.equal(await recovery(page).count(), 0)
    await page.waitForFunction(key => localStorage.getItem(key) == null, 'cutboard:draft:v1:' + id + ':' + date)
  })

  await check('a new day shows cloud history without prompting about an earlier draft', {
    draft: { ...log, weight: 84 }, now: '2026-12-04T00:30:00Z',
  }, async ({ page, writes }) => {
    assert.equal(await weight(page).inputValue(), '')
    assert.equal(await recovery(page).count(), 0)
    await button(page, '‹').click()
    await page.waitForFunction(() => document.querySelector('input[aria-label="Weight"]')?.value === '85')
    assert.equal(await recovery(page).count(), 0)
    assert.deepEqual(writes, [])
  })

  await check('a stale edit reloads the cloud value while the field is focused', {}, async ({ page, rows, save, writes, id }) => {
    save('log:' + date, { ...log, weight: 83 }, '2026-12-03T00:30:01.000Z')
    await weight(page).fill('84')
    await page.waitForFunction(() => document.querySelector('input[aria-label="Weight"]').value === '83')
    await weight(page).press('Tab')
    await page.waitForFunction(key => localStorage.getItem(key) == null, 'cutboard:draft:v1:' + id + ':' + date)
    assert.equal(await recovery(page).count(), 0)
    assert.equal(rows.get('log:' + date).value.weight, 83)
    assert.deepEqual(writes, [])
    await weight(page).fill('82')
    await weight(page).press('Enter')
    await until(() => rows.get('log:' + date).value.weight === 82)
    assert.deepEqual(writes, ['log:' + date])
  })

  await check('focus refreshes a clean day and sign-out does not resubmit acknowledged edits', {}, async ({ page, rows, save, writes, id }) => {
    await weight(page).fill('84')
    await weight(page).press('Enter')
    await until(() => rows.get('log:' + date).value.weight === 84)
    await page.waitForFunction(key => localStorage.getItem(key) == null, 'cutboard:draft:v1:' + id + ':' + date)
    save('log:' + date, { ...log, weight: 83 }, '2026-12-03T00:30:01.000Z')
    await page.evaluate(() => window.dispatchEvent(new Event('focus')))
    await page.waitForFunction(() => document.querySelector('input[aria-label="Weight"]').value === '83')
    await button(page, 'Sign Out').click()
    await page.getByPlaceholder('you@email.com').waitFor()
    assert.deepEqual(writes, ['log:' + date])
  })

  await check('the private dashboard stays usable during a food outage and the workout survives switching tabs', { flags: { foods: true } }, async ({ page }) => {
    await page.getByRole('alert').filter({ hasText: 'Fixture food library unavailable' }).waitFor()
    await button(page, 'Workout').click()
    await page.getByRole('button', { name: /Start a Workout/ }).click()
    await page.locator('textarea').fill('Workout in progress')
    await button(page, 'Today').click()
    await weight(page).waitFor()
    await button(page, 'Workout').click()
    assert.equal(await page.locator('textarea').inputValue(), 'Workout in progress')
  })

  await check('a failed recipe save keeps the complete editor open for retry', { flags: { recipeWrite: true } }, async ({ page, flags, rows }) => {
    await button(page, 'Nutrition').click()
    await page.getByRole('button', { name: /Build a Meal|Build Meal|New Recipe/i }).click()
    const recipe = page.getByRole('dialog', { name: 'Recipe builder' })
    await recipe.getByPlaceholder('e.g. Dal-rice-ghee bowl').fill('Recipe retry fixture')
    await recipe.getByRole('textbox').nth(1).fill('paneer')
    await recipe.getByRole('button', { name: /Paneer/ }).first().click()
    await recipe.getByRole('button', { name: /Save Meal/ }).click()
    await recipe.getByRole('alert').filter({ hasText: 'could not be saved' }).waitFor()
    assert.equal(await recipe.getByPlaceholder('e.g. Dal-rice-ghee bowl').inputValue(), 'Recipe retry fixture')
    flags.recipeWrite = false
    await recipe.getByRole('button', { name: /Save Meal/ }).click()
    await recipe.waitFor({ state: 'hidden' })
    assert(rows.get('recipes').value.some(item => item.name === 'Recipe retry fixture'))
  })

  await check('a failed shared-food save keeps the values and can be retried', { flags: { foodWrite: true } }, async ({ page, flags }) => {
    await button(page, '+ Add Meal').click()
    await button(page, 'From Food Database').click()
    const picker = page.getByRole('dialog', { name: 'Food database' })
    await picker.getByRole('button', { name: '+ Add Custom Food to Database' }).click()
    const name = picker.getByPlaceholder('e.g. Homemade protein bar')
    await name.fill('Shared food retry fixture')
    await picker.getByRole('spinbutton', { name: /Calories per/ }).fill('150')
    await picker.getByRole('button', { name: 'Save to Database' }).click()
    await picker.getByRole('alert').filter({ hasText: 'could not be saved' }).waitFor()
    assert.equal(await name.inputValue(), 'Shared food retry fixture')
    flags.foodWrite = false
    await picker.getByRole('button', { name: 'Save to Database' }).click()
    await picker.getByText('Shared food retry fixture', { exact: true }).waitFor()
    await picker.getByRole('button', { name: 'Add to Today' }).waitFor()
  })

  await check('reset retains recipes through a failed photo cleanup and allows a separate retry', { flags: { photos: true } }, async ({ page, rows, flags }) => {
    await button(page, 'Settings').click()
    page.on('dialog', dialog => dialog.accept())
    await button(page, 'Reset all data & start fresh').click()
    await page.getByRole('heading', { name: 'Account records reset' }).waitFor()
    assert.equal(rows.has('setup'), false)
    assert.equal(rows.has('log:' + date), false)
    assert.equal(rows.get('recipes').value[0].name, 'Saved recipe')
    flags.photos = false
    await button(page, 'Retry photo cleanup').click()
    await page.getByText('Setup Your Profile', { exact: true }).waitFor()
    assert.equal(rows.get('recipes').value[0].name, 'Saved recipe')
  })

  assert.deepEqual(errors, [])
} finally {
  await browser.close()
}
