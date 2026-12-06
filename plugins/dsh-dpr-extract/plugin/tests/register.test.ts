// Registers the plugin against the real @deepseek-ai/dsh-tools defineTool (workspace build) and
// checks the compiled parameter schemas. Runs under tsx so workspace imports resolve from source.
import { test } from 'node:test'
import assert from 'node:assert/strict'
import { apply } from '../src/index.ts'

test('apply registers 11 dpr_* tools with compiled schemas', () => {
  const tools: Array<{ name: string; parameters: { type: string; required?: string[]; properties: Record<string, unknown> } }> = []
  apply({ tools: { register: (t: never) => { tools.push(t) } } } as never, { sidecarDir: '.' })
  assert.equal(tools.length, 11)
  assert.ok(tools.every((t) => t.name.startsWith('dpr_') || t.name === 'std_ingest'))
  const reg = tools.find((t) => t.name === 'dpr_register')!
  assert.equal(reg.parameters.type, 'object')
  assert.deepEqual([...(reg.parameters.required ?? [])].sort(), ['doc_type', 'pdf', 'project'])
  assert.ok('revision' in reg.parameters.properties)
})
