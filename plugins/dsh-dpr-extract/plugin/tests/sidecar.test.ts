// node --experimental-strip-types --test tests/sidecar.test.ts   (Node >= 22.6; no DSH runtime needed)
import { test } from 'node:test'
import assert from 'node:assert/strict'
import { fileURLToPath } from 'node:url'
import { dirname, resolve } from 'node:path'
import { runSidecar, sidecarArgv } from '../src/sidecar.ts'

const SIDECAR = resolve(dirname(fileURLToPath(import.meta.url)), '../../sidecar')
const PY = process.env.HYPERION_PYTHON ?? 'python3'
const DSN = process.env.HYPERION_TEST_TOOL_DSN

test('argv is fixed and rejects unknown tools', () => {
  assert.deepEqual(sidecarArgv('dpr_facts', { project: 'P' }), ['-m', 'hyperion_extract.cli', 'tool', 'dpr_facts', '{"project":"P"}'])
  assert.throws(() => sidecarArgv('rm_rf' as never, {}), /unknown dpr tool/)
})

test('sidecar refuses a non-local database and reports ok:false', async () => {
  const r = await runSidecar({ python: PY, cwd: SIDECAR, dsn: 'postgresql://u@db.example.com/x', timeoutMs: 60_000 }, 'dpr_facts', { project: 'P' })
  assert.equal(r.ok, false)
  assert.match((r as { error: string }).error, /local only/)
})

test('real sidecar round trip', { skip: DSN === undefined && 'HYPERION_TEST_TOOL_DSN not set' }, async () => {
  const r = await runSidecar({ python: PY, cwd: SIDECAR, dsn: DSN, timeoutMs: 60_000 }, 'dpr_extract_status', { project: 'NONE' })
  assert.equal(r.ok, true)
})
