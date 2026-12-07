import { spawn } from 'node:child_process'
import { build, preview } from 'vite'

const variants = [
  { demo: '1', directory: 'demo', scripts: ['browser-smoke', 'consistency-smoke', 'reanchor-smoke'] },
  { demo: '0', directory: 'account', scripts: ['cloud-smoke', 'account-smoke', 'reliability-smoke'] },
]

function runScript(script, url) {
  return new Promise((resolve, reject) => {
    const processHandle = spawn(process.execPath, [`scripts/${script}.mjs`], {
      stdio: 'inherit', windowsHide: true, env: { ...process.env, TEST_URL: url },
    })
    processHandle.once('error', reject)
    processHandle.once('exit', (code, signal) => code === 0
      ? resolve() : reject(new Error(`${script} failed (${signal || code}).`)))
  })
}

for (const { demo, directory, scripts } of variants) {
  process.env.VITE_DEMO = demo
  process.env.VITE_SUPABASE_URL = 'https://cutiq-test.invalid'
  process.env.VITE_SUPABASE_ANON_KEY = 'fixture-key'
  const output = { outDir: `artifacts/test-e2e/${directory}` }
  await build({ build: output })
  const server = await preview({ build: output, preview: { host: '127.0.0.1', port: 0, strictPort: true } })
  const url = `http://127.0.0.1:${server.httpServer.address().port}`
  try {
    for (const script of scripts) await runScript(script, url)
  } finally {
    await new Promise(resolve => server.httpServer.close(resolve))
  }
}
