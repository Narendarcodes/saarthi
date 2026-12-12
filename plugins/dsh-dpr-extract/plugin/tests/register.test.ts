// Registers the plugin against the real @deepseek-ai/dsh-tools defineTool (workspace build) and
// checks the compiled parameter schemas. Runs under tsx so workspace imports resolve from source.
import { test } from 'node:test'
import assert from 'node:assert/strict'
import { apply, prune } from '../src/index.ts'

test('apply registers 13 dpr_* tools with compiled schemas', () => {
  const tools: Array<{ name: string; parameters: { type: string; required?: string[]; properties: Record<string, unknown> } }> = []
  apply({ tools: { register: (t: never) => { tools.push(t) } } } as never, { sidecarDir: '.' })
  assert.equal(tools.length, 13)
  assert.ok(tools.every((t) => t.name.startsWith('dpr_') || t.name === 'std_ingest'))
  const reg = tools.find((t) => t.name === 'dpr_register')!
  assert.equal(reg.parameters.type, 'object')
  assert.deepEqual([...(reg.parameters.required ?? [])].sort(), ['doc_type', 'pdf', 'project'])
  assert.ok('revision' in reg.parameters.properties)
})

test('prune drops the omitted keys and null values at any depth and keeps the rest', () => {
  const r = { count: 1, findings: [{ id: 'x', rule_id: 'T2P-01', clause: null, evidence: [{ doc_id: 'd', bbox: [0, 1], page: 134, raw_value: '2.009' }] }] }
  assert.deepEqual(prune(r, new Set(['id', 'doc_id', 'bbox'])), { count: 1, findings: [{ rule_id: 'T2P-01', evidence: [{ page: 134, raw_value: '2.009' }] }] })
})

test('Spec 14: the BOQ tools are read-only and take an optional sheet / state filter', () => {
  const tools: Array<{ name: string; isConcurrencySafe: (a: never) => boolean; parameters: { required?: string[]; properties: Record<string, unknown> } }> = []
  apply({ tools: { register: (t: never) => { tools.push(t) } } } as never, { sidecarDir: '.', tools: ['dpr_boq_findings', 'dpr_boq_items'] })
  assert.deepEqual(tools.map(t => t.name), ['dpr_boq_findings', 'dpr_boq_items'])
  assert.ok(tools.every(t => t.isConcurrencySafe({ project: 'P' } as never)))
  const items = tools[1]!
  assert.deepEqual([...(items.parameters.required ?? [])], ['project'])
  assert.ok('sheet' in items.parameters.properties && 'state' in items.parameters.properties)
})
