/* eslint-disable @typescript-eslint/explicit-function-return-type -- plain JS Node test, no type annotations possible */
import assert from 'node:assert/strict'
import { test } from 'node:test'
import { createAgyBrain } from './brain-provider.ts'
import { runStudyTurn } from './acp-client.ts'

const day = () => {
  const d = new Date()
  return [d.getFullYear(), d.getMonth() + 1, d.getDate()]
    .map((x) => String(x).padStart(2, '0'))
    .join('-')
}
const facts = {
  ended_sessions: 4,
  source_checked_gate_passes: 2,
  review_ratings: 8,
  scored_pyq_attempts: 3,
  mains_submissions: 1,
  plan_committed: true
}
const req = { requestId: 'a'.repeat(32), question: 'What can I revise?', approved: true }
const encode = new TextEncoder()
const decode = new TextDecoder()
const wire = (m) => encode.encode(JSON.stringify({ jsonrpc: '2.0', ...m }) + '\n')
function fixture(messages) {
  const writes = []
  let closed = false
  return {
    writes,
    closed: () => closed,
    worker: {
      workspace: 'C:\\sandbox\\worker',
      open: () => ({
        async write(bytes) {
          writes.push(JSON.parse(decode.decode(bytes)))
        },
        async read() {
          return messages.shift() ?? null
        },
        close() {
          closed = true
        }
      })
    }
  }
}
const prefix = [
  wire({ id: 1, result: { protocolVersion: 1 } }),
  wire({ id: 2, result: { sessionId: 's' } })
]
const response = wire({
  method: 'session/update',
  params: {
    sessionId: 's',
    update: {
      sessionUpdate: 'agent_message_chunk',
      content: { type: 'text', text: 'Review first.' }
    }
  }
})
const readContext = async () => ({ local_date: day(), facts })

test('not connected never reads context, even with valid approved prompt', async () => {
  const brain = createAgyBrain({
    readContext: async () => {
      throw Error('context access')
    },
    runTurn: runStudyTurn
  })
  assert.deepEqual(brain.status(), { kind: 'not_connected' })
  assert.deepEqual(await brain.ask(1, req), { kind: 'not_connected' })
})

test('explicit main-owned context plus injected transport returns text; no raw context leaks', async () => {
  const f = fixture([...prefix, response, wire({ id: 3, result: { stopReason: 'end_turn' } })])
  const brain = createAgyBrain({ worker: f.worker, readContext, runTurn: runStudyTurn })
  assert.deepEqual(brain.status(), { kind: 'ready' })
  assert.deepEqual(await brain.ask(1, { ...req, approved: false }), { kind: 'invalid_input' })
  assert.equal(f.writes.length, 0)
  assert.deepEqual(await brain.ask(1, req), { kind: 'answer', text: 'Review first.' })
  assert.equal(f.closed(), true)
  assert.deepEqual(JSON.parse(f.writes[2].params.prompt[0].text).study_facts, facts)
})

test('auth-required is distinct and no fallback or auto-retry runs', async () => {
  const f = fixture([wire({ id: 1, error: { code: -32000, message: 'private' } })])
  const brain = createAgyBrain({ worker: f.worker, readContext, runTurn: runStudyTurn })
  assert.deepEqual(await brain.ask(1, req), { kind: 'auth_required' })
  assert.deepEqual(brain.status(), { kind: 'auth_required' })
  assert.equal(f.writes.length, 1)
})

test('wrong owner/request cannot cancel; cancel while context loads never opens transport', async () => {
  let resolve
  const f = fixture([])
  const brain = createAgyBrain({
    worker: f.worker,
    readContext: () =>
      new Promise((r) => {
        resolve = r
      }),
    runTurn: runStudyTurn
  })
  const pending = brain.ask(1, req)
  assert.deepEqual(brain.status(), { kind: 'busy' })
  assert.equal(brain.cancel(2, req.requestId), false)
  assert.equal(brain.cancel(1, 'b'.repeat(32)), false)
  assert.equal(brain.cancel(1, req.requestId), true)
  assert.deepEqual(await pending, { kind: 'cancelled' })
  resolve?.({ local_date: day(), facts })
  assert.equal(f.writes.length, 0)
  assert.deepEqual(brain.status(), { kind: 'ready' })
})

test('a stale or expanded fact snapshot never opens worker', async () => {
  for (const context of [
    { local_date: '2000-01-01', facts },
    { local_date: day(), facts: { ...facts, note: 'private' } }
  ]) {
    const f = fixture([])
    const brain = createAgyBrain({
      worker: f.worker,
      readContext: async () => context,
      runTurn: runStudyTurn
    })
    assert.deepEqual(await brain.ask(1, req), { kind: 'context_unavailable' })
    assert.equal(f.writes.length, 0)
  }
})
