/* eslint-disable @typescript-eslint/explicit-function-return-type -- plain JS Node test, no type annotations possible */
import assert from 'node:assert/strict'
import { test } from 'node:test'
import { runStudyTurn, AcpFailure } from './acp-client.ts'

const enc = new TextEncoder()
const dec = new TextDecoder()
const wire = (obj) => enc.encode(JSON.stringify({ jsonrpc: '2.0', ...obj }) + '\n')
const facts = {
  ended_sessions: 4,
  source_checked_gate_passes: 2,
  review_ratings: 8,
  scored_pyq_attempts: 3,
  mains_submissions: 1,
  plan_committed: true
}
const options = {
  question: 'What should I revise?',
  facts,
  approved: true,
  workspace: 'C:\\isolated\\work',
  timeoutMs: 1000
}
const result = (id, result) => ({ id, result })
const text = (str, sessionId = 's1') => ({
  method: 'session/update',
  params: {
    sessionId,
    update: { sessionUpdate: 'agent_message_chunk', content: { type: 'text', text: str } }
  }
})
function fake(frames) {
  const writes = []
  let closed = false
  const transport = {
    async read() {
      return frames.shift() ?? null
    },
    async write(data) {
      writes.push(JSON.parse(dec.decode(data)))
    },
    close() {
      closed = true
    }
  }
  return { transport, writes, closed: () => closed }
}
function prefix(extra = {}) {
  return [
    wire(result(1, { protocolVersion: 1, agentCapabilities: {}, ...extra })),
    wire(result(2, { sessionId: 's1' }))
  ]
}

test('one explicit turn, UTF8 split frames, exact typed context, no capabilities or MCP', async () => {
  const stream = wire(text('Study संविधान.'))
  const f = fake([
    ...prefix(),
    stream.slice(0, stream.length - 5),
    stream.slice(stream.length - 5),
    wire(text(' Review first.')),
    wire(result(3, { stopReason: 'end_turn' }))
  ])
  const out = await runStudyTurn(() => f.transport, options)
  assert.equal(out.text, 'Study संविधान. Review first.')
  assert.equal(f.closed(), true)
  assert.deepEqual(f.writes[0].params.clientCapabilities, {
    fs: { readTextFile: false, writeTextFile: false },
    terminal: false
  })
  assert.deepEqual(f.writes[1].params.mcpServers, [])
  const prompt = JSON.parse(f.writes[2].params.prompt[0].text)
  assert.deepEqual(prompt.study_facts, facts)
  assert.equal(prompt.question, options.question)
})

test('unapproved or untyped input never opens transport', async () => {
  for (const input of [
    { ...options, approved: false },
    { ...options, facts: { ...facts, private_note: 'no' } },
    { ...options, workspace: 'relative' }
  ]) {
    await assert.rejects(
      () =>
        runStudyTurn(() => {
          throw Error('opened')
        }, input),
      AcpFailure
    )
  }
})

test('permission and fs callbacks are denied, tool update aborts, no output delivered', async () => {
  for (const msg of [
    {
      id: 99,
      method: 'session/request_permission',
      params: { sessionId: 's1', options: [{ kind: 'allow_once', optionId: 'yes' }] }
    },
    { id: 99, method: 'fs/read_text_file', params: { path: 'C:\\secret' } },
    {
      method: 'session/update',
      params: { sessionId: 's1', update: { sessionUpdate: 'tool_call' } }
    }
  ]) {
    const f = fake([...prefix(), wire(msg)])
    await assert.rejects(
      () => runStudyTurn(() => f.transport, options),
      (e) => e.code === 'policy_denied'
    )
    assert.ok(f.closed())
    assert.ok(f.writes.some((w) => w.method === 'session/cancel'))
    assert.equal(JSON.stringify(f.writes).includes('C:\\\\secret'), false)
    if (msg.id)
      assert.ok(
        f.writes.some(
          (w) => w.id === 99 && ('error' in w || w.result.outcome.outcome === 'cancelled')
        )
      )
  }
})

test('auth-required and malformed/wrong-session/bounded messages fail closed', async () => {
  for (const [frames, code] of [
    [[wire({ id: 1, error: { code: -32000, message: 'secret error' } })], 'auth_required'],
    [[...prefix(), enc.encode('not json\n')], 'protocol_error'],
    [[...prefix(), wire(text('wrong', 'another'))], 'protocol_error'],
    [[...prefix(), enc.encode('x'.repeat(70000))], 'limit'],
    [[...prefix(), wire(result(3, { stopReason: 'max_tokens' }))], 'incomplete']
  ]) {
    const f = fake(frames)
    await assert.rejects(
      () => runStudyTurn(() => f.transport, options),
      (e) => e.code === code && !e.message.includes('secret error')
    )
    assert.ok(f.closed())
  }
})

test('timeout and explicit cancellation close the injected transport', async () => {
  const cancel = new AbortController()
  const f = fake(prefix())
  const old = f.transport.read
  f.transport.read = () => new Promise(() => {})
  await assert.rejects(
    () => runStudyTurn(() => f.transport, { ...options, timeoutMs: 15 }),
    (e) => e.code === 'timeout'
  )
  assert.ok(f.closed())
  const g = fake([])
  g.transport.read = f.transport.read
  const pending = runStudyTurn(() => g.transport, { ...options, signal: cancel.signal })
  cancel.abort()
  await assert.rejects(
    () => pending,
    (e) => e.code === 'cancelled'
  )
  assert.ok(g.closed())
  void old
})

test('optional close is negotiated, malformed paths, responses and teardown fail safely', async () => {
  const f = fake([
    ...prefix({ agentCapabilities: { sessionCapabilities: { close: {} } } }),
    wire(text('Done.')),
    wire(result(3, { stopReason: 'end_turn' })),
    wire(result(4, {}))
  ])
  assert.equal((await runStudyTurn(() => f.transport, options)).text, 'Done.')
  assert.equal(f.writes.at(-1).method, 'session/close')
  for (const workspace of [
    'C:\\safe/../other',
    'C:\\safe\\..',
    'C:\\safe\\NUL.txt',
    'C:\\safe\\x:stream'
  ]) {
    await assert.rejects(
      () =>
        runStudyTurn(
          () => {
            throw Error('opened')
          },
          { ...options, workspace }
        ),
      (e) => e.code === 'invalid_input'
    )
  }
  const g = fake([...prefix(), wire(text('Done.')), wire(result(3, { stopReason: 'end_turn' }))])
  g.transport.close = () => {
    throw Error('private native failure')
  }
  await assert.rejects(
    () => runStudyTurn(() => g.transport, options),
    (e) => e.code === 'unavailable' && !e.message.includes('private')
  )
})
