import { chromium } from 'playwright';
import assert from 'node:assert/strict';
import { mkdir } from 'node:fs/promises';
import { today, shiftDay } from '../src/lib/calendar.js';

// Isolated demo fixtures exercise the actual save flow without live account data.
const date = today('Asia/Kolkata');
const key = 'cutboard:demo:v3';
const setup = { name:'Re-anchor check', age:27, height:178, sex:'male', activity:'mod', startWeight:90,
  startBF:25, goalBF:12, startDate:shiftDay(date, -42), cutLength:90, stepGoal:10000 };
const startingAnchor = { date:setup.startDate, weight:90, bf:25 };
const seed = [['setup', setup], ['cut_intel', { anchor:startingAnchor, strengthReports:[] }],
  ['recipes', []], ['routines', []], ['workout_history', []],
  ...Array.from({ length:43 }, (_, i) => {
    const day = shiftDay(setup.startDate, i);
    return [`log:${day}`, { date:day, weight:90 - i * .1, steps:10000, meals:[{ name:'Daily total', cals:2000 }] }];
  })];
const browser = await chromium.launch({ channel:process.env.BROWSER_CHANNEL || 'msedge', headless:true });
const context = await browser.newContext({ timezoneId:'Asia/Kolkata', serviceWorkers:'block' });
const page = await context.newPage();
const errors = [];
page.on('pageerror', error => errors.push(error.message));
await page.addInitScript(({ key, seed }) => {
  if (!localStorage.getItem(key)) localStorage.setItem(key, JSON.stringify(seed));
}, { key, seed });
const stored = name => page.evaluate(({ key, name }) => new Map(JSON.parse(localStorage.getItem(key))).get(name), { key, name });
const nav = name => page.getByRole('button', { name, exact:true }).first().click();
const body = page.locator('details').filter({ has:page.getByText('Body Composition', { exact:true }) });
const openComposition = async () => {
  await nav('Cut IQ');
  if (await body.getAttribute('open') == null) await body.locator('summary').click();
};
const enterAnchor = async bf => {
  await body.getByRole('button', { name:'Re-anchor', exact:true }).click();
  await body.getByLabel('Weight (kg)', { exact:true }).fill('85.8');
  await body.getByLabel('Body fat %', { exact:true }).fill(String(bf));
};

try {
  await mkdir('artifacts', { recursive:true });
  await page.goto(process.env.TEST_URL || 'http://127.0.0.1:5173');
  await page.getByText('of 2069 kcal', { exact:true }).waitFor();
  await openComposition();
  assert.match(await body.innerText(), /Goal weight: 76\.7 kg/);
  await enterAnchor(15);
  await body.getByText('New goal: 82.9 kg', { exact:false }).waitFor();
  await body.getByRole('button', { name:'Save Anchor', exact:true }).click();
  await body.getByRole('status').waitFor();
  await body.getByText('15%', { exact:true }).waitFor();
  assert.match(await body.innerText(), /Goal weight: 82\.9 kg/);
  assert.match(await body.innerText(), /Of 0 kg lost since anchor/);
  assert.match(await page.getByText('kg to goal', { exact:true }).locator('..').innerText(), /3\.2/);
  const savedAnchor = (await stored('cut_intel')).anchor;
  assert.deepEqual({ date:savedAnchor.date, weight:savedAnchor.weight, bf:savedAnchor.bf }, { date, weight:85.8, bf:15 });
  assert.equal(savedAnchor.goal.source, 'body_fat');
  assert.equal((await stored('cut_intel')).anchorHistory.length, 2);
  assert.equal((await stored('setup')).goalWeight, undefined);
  await nav('Today');
  await page.getByText('of 2246 kcal', { exact:true }).waitFor();
  await page.waitForFunction(({ key, date }) => new Map(JSON.parse(localStorage.getItem(key)))
    .get(`log:${date}`)?.planSnapshot?.target === 2246, { key, date });
  await nav('Progress');
  assert.match(await page.getByText('Current BF %', { exact:true }).locator('..').innerText(), /15/);

  // An unrelated profile save must retain BF-goal mode and the re-anchored target.
  await page.getByRole('button', { name:'Settings', exact:true }).click();
  assert.equal(await page.getByLabel('Target Scale Weight (kg)', { exact:true }).inputValue(), '');
  await page.getByText('Goal Weight', { exact:true }).locator('..').getByText('82.9', { exact:true }).waitFor();
  await page.getByRole('button', { name:'Save Changes', exact:true }).click();
  await page.getByRole('button', { name:'Today', exact:true }).first().waitFor();
  assert.equal((await stored('setup')).goalSource, 'starting_body_fat');
  await page.reload();
  await page.getByText('of 2246 kcal', { exact:true }).waitFor();
  await openComposition();
  await body.getByText('15%', { exact:true }).waitFor();
  assert.match(await body.innerText(), /Goal weight: 82\.9 kg/);
  for (const width of [1440, 390]) {
    await page.setViewportSize({ width, height:1000 });
    assert.ok(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth));
    await page.screenshot({ path:`artifacts/reanchor-${width}.png`, fullPage:true });
  }
  console.log('PASS BF re-anchor updates goal 76.7 → 82.9 kg, remaining loss, forecast and food 2069 → 2246 kcal; profile saves and reload retain the result');

  // Explicit kg goals remain a user choice, with clear feedback in the form.
  await page.getByRole('button', { name:'Settings', exact:true }).click();
  await page.getByLabel('Target Scale Weight (kg)', { exact:true }).fill('79');
  await page.getByRole('button', { name:'Save Changes', exact:true }).click();
  await page.getByRole('button', { name:'Today', exact:true }).first().waitFor();
  assert.equal((await stored('setup')).goalSource, 'scale');
  await nav('Today');
  await page.getByText('of 2069 kcal', { exact:true }).waitFor();
  await page.waitForFunction(({ key, date }) => new Map(JSON.parse(localStorage.getItem(key)))
    .get(`log:${date}`)?.planSnapshot?.target === 2069, { key, date });
  await openComposition();
  const fixedTarget = (await stored(`log:${date}`)).planSnapshot.target;
  await enterAnchor(14);
  await body.getByRole('checkbox', { name:'Recalculate goal weight for 12% body fat', exact:true }).uncheck();
  await body.getByText('Keeping your 79.0 kg weight goal.', { exact:false }).waitFor();
  await body.getByRole('button', { name:'Save Anchor', exact:true }).click();
  await body.getByRole('status').waitFor();
  await body.getByText('14%', { exact:true }).waitFor();
  assert.match(await body.innerText(), /Goal weight: 79\.0 kg/);
  assert.equal((await stored(`log:${date}`)).planSnapshot.target, fixedTarget);
  const initialContext = await browser.newContext({ timezoneId:'Asia/Kolkata', serviceWorkers:'block' });
  const initialPage = await initialContext.newPage();
  initialPage.on('pageerror', error => errors.push(error.message));
  await initialPage.addInitScript(({ key, seed }) => {
    if (!localStorage.getItem(key)) localStorage.setItem(key, JSON.stringify(seed));
  }, { key, seed:seed.filter(([name]) => name !== 'cut_intel') });
  await initialPage.goto(process.env.TEST_URL || 'http://127.0.0.1:5173');
  await initialPage.getByRole('button', { name:'Settings', exact:true }).click();
  await initialPage.getByText('Start Body Fat %', { exact:true }).locator('..').locator('input').fill('20');
  await initialPage.getByText('Goal Weight', { exact:true }).locator('..').getByText('81.8', { exact:true }).waitFor();
  await initialPage.getByRole('button', { name:'Save Changes', exact:true }).click();
  await initialPage.getByText('81.8kg', { exact:true }).first().waitFor();
  await initialContext.close();

  // Reported regression: a previously saved kg target hid the effect of a BF
  // re-anchor. Use the exact reported BF values and 5.49 kg remaining readout.
  const savedContext = await browser.newContext({ timezoneId:'Asia/Kolkata', serviceWorkers:'block' });
  const savedPage = await savedContext.newPage();
  savedPage.on('pageerror', error => errors.push(error.message));
  const savedProfile = { ...setup, startWeight:78.1, goalWeight:66.6, goalSource:'scale', modelVersion:9 };
  const savedSeed = [['setup', savedProfile], ['cut_intel', { anchor:{ date, weight:72.1, bf:18.7 }, strengthReports:[] }],
    ['recipes', []], ['routines', []], ['workout_history', []],
    ...Array.from({ length:43 }, (_, i) => {
      const day = shiftDay(setup.startDate, i);
      return [`log:${day}`, { date:day, weight:i < 36 ? 78.1 - (78.1 - 72.09) * i / 36 : 72.09,
        steps:10000, meals:[{ name:'Daily total', cals:2000 }] }];
    })];
  await savedPage.addInitScript(({ key, seed }) => {
    if (!localStorage.getItem(key)) localStorage.setItem(key, JSON.stringify(seed));
  }, { key, seed:savedSeed });
  const savedNav = name => savedPage.getByRole('button', { name, exact:true }).first().click();
  await savedPage.goto(process.env.TEST_URL || 'http://127.0.0.1:5173');
  await savedNav('Cut IQ');
  const savedBody = savedPage.locator('details').filter({ has:savedPage.getByText('Body Composition', { exact:true }) });
  await savedBody.locator('summary').click();
  assert.match(await savedPage.getByText('kg to goal', { exact:true }).locator('..').innerText(), /5\.49/);
  await savedBody.getByRole('button', { name:'Re-anchor', exact:true }).click();
  assert.equal(await savedBody.getByRole('checkbox', { name:'Recalculate goal weight for 12% body fat', exact:true }).isChecked(), true);
  await savedBody.getByLabel('Weight (kg)', { exact:true }).fill('72.1');
  await savedBody.getByLabel('Body fat %', { exact:true }).fill('17.5');
  await savedBody.getByText('Remaining loss: 5.49 kg → 4.49 kg', { exact:true }).waitFor();
  await savedBody.getByRole('button', { name:'Save Anchor', exact:true }).click();
  await savedBody.getByRole('status').waitFor();
  assert.match(await savedPage.getByText('kg to goal', { exact:true }).locator('..').innerText(), /4\.49/);
  await savedPage.getByText('67.6kg', { exact:true }).first().waitFor();
  await savedNav('Progress');
  assert.match(await savedPage.getByText('Current BF %', { exact:true }).locator('..').innerText(), /17\.5/);
  await savedPage.getByRole('button', { name:'Settings', exact:true }).click();
  assert.equal(await savedPage.getByLabel('Target Scale Weight (kg)', { exact:true }).inputValue(), '');
  await savedPage.getByText('Goal Weight', { exact:true }).locator('..').getByText('67.6', { exact:true }).waitFor();
  await savedPage.getByRole('button', { name:'Save Changes', exact:true }).click();
  await savedPage.getByRole('button', { name:'Today', exact:true }).first().waitFor();
  await savedPage.reload();
  await savedNav('Cut IQ');
  assert.match(await savedPage.getByText('kg to goal', { exact:true }).locator('..').innerText(), /4\.49/);
  await savedPage.setViewportSize({ width:390, height:1000 });
  assert.ok(await savedPage.evaluate(() => document.documentElement.scrollWidth <= innerWidth));
  await savedPage.screenshot({ path:'artifacts/reanchor-saved-profile-390.png', fullPage:true });
  // Choosing the old fixed kg value explicitly must override the anchor, too.
  await savedPage.getByRole('button', { name:'Settings', exact:true }).click();
  await savedPage.getByLabel('Target Scale Weight (kg)', { exact:true }).fill('66.6');
  await savedPage.getByRole('button', { name:'Save Changes', exact:true }).click();
  await savedPage.getByRole('button', { name:'Today', exact:true }).first().waitFor();
  await savedNav('Cut IQ');
  assert.match(await savedPage.getByText('kg to goal', { exact:true }).locator('..').innerText(), /5\.49/);
  await savedContext.close();

  const missingContext = await browser.newContext({ timezoneId:'Asia/Kolkata', serviceWorkers:'block' });
  const missingPage = await missingContext.newPage();
  missingPage.on('pageerror', error => errors.push(error.message));
  await missingPage.addInitScript(({ key, seed }) => {
    if (!localStorage.getItem(key)) localStorage.setItem(key, JSON.stringify(seed));
  }, { key, seed:savedSeed.map(([name, value]) => [name, name === 'setup' ? { ...value, startBF:null, goalBF:null } : value]) });
  await missingPage.goto(process.env.TEST_URL || 'http://127.0.0.1:5173');
  await missingPage.getByRole('button', { name:'Cut IQ', exact:true }).click();
  const missingBody = missingPage.locator('details').filter({ has:missingPage.getByText('Body Composition', { exact:true }) });
  await missingBody.locator('summary').click();
  await missingBody.getByRole('button', { name:'Re-anchor', exact:true }).click();
  await missingBody.getByLabel('Weight (kg)', { exact:true }).fill('72.1');
  await missingBody.getByLabel('Body fat %', { exact:true }).fill('17.5');
  await missingBody.getByRole('button', { name:'Save Anchor', exact:true }).click();
  assert.equal(await missingBody.getByLabel('Goal body fat %', { exact:true }).evaluate(input => input.validity.valueMissing), true);
  assert.equal(await missingPage.evaluate(key => new Map(JSON.parse(localStorage.getItem(key))).get('cut_intel').anchor.bf, key), 18.7);
  await missingBody.getByLabel('Goal body fat %', { exact:true }).fill('12');
  await missingBody.getByText('Remaining loss: 5.49 kg → 4.49 kg', { exact:true }).waitFor();
  await missingBody.getByRole('button', { name:'Save Anchor', exact:true }).click();
  await missingBody.getByRole('status').waitFor();
  assert.match(await missingPage.getByText('kg to goal', { exact:true }).locator('..').innerText(), /4\.49/);
  await missingPage.getByRole('button', { name:'Settings', exact:true }).click();
  await missingPage.getByRole('button', { name:'Save Changes', exact:true }).click();
  await missingPage.getByRole('button', { name:'Today', exact:true }).first().waitFor();
  await missingPage.reload();
  await missingPage.getByRole('button', { name:'Cut IQ', exact:true }).click();
  assert.match(await missingPage.getByText('kg to goal', { exact:true }).locator('..').innerText(), /4\.49/);
  await missingContext.close();
  assert.deepEqual(errors, []);
  console.log('PASS profiles missing starting/goal BF must enter a target, then update kg remaining and retain it through Settings and reload');
  console.log('PASS saved kg profile: 18.7 → 17.5% BF changes remaining loss 5.49 → 4.49 kg in Cut IQ, header and Progress; reload/settings retain the goal and explicit later edits win');
  console.log('PASS explicit scale goals keep their calorie plan, composition resets exactly, starting BF edits retain BF-goal mode, and no browser runtime errors occur');
} catch (error) {
  console.log((await page.locator('body').innerText()).slice(-5000));
  await page.screenshot({ path:'artifacts/reanchor-failure.png', fullPage:true });
  throw error;
} finally {
  await browser.close();
}
