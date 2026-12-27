import assert from 'node:assert/strict'
import path from 'node:path'
import { test } from 'node:test'
import { resolveSidecarCommand } from './sidecar.ts'

const desktop = path.resolve('checkout with spaces', 'apps', 'desktop')
const fixture = path.join(desktop, 'e2e', 'lecture_fixture.py')

test('source smoke runs its Python fixture through the existing uv project interpreter', () => {
  const resolved = resolveSidecarCommand(desktop, { JARVIS_SIDECAR_BIN: fixture })
  assert.equal(resolved.command, 'uv')
  assert.deepEqual(resolved.args(5555), [
    'run',
    '--locked',
    '--project',
    path.join(desktop, '..', 'sidecar'),
    'python',
    fixture,
    '--port',
    '5555'
  ])
})

test('relative source Python fixture paths are refused instead of guessed from a working directory', () => {
  assert.throws(
    () => resolveSidecarCommand(desktop, { JARVIS_SIDECAR_BIN: 'lecture_fixture.py' }),
    /absolute/i
  )
})

test('source binary overrides and normal launch keep their exact command and arguments', () => {
  const bin = path.join(desktop, 'jarvis.exe')
  const override = resolveSidecarCommand(desktop, { JARVIS_SIDECAR_BIN: bin })
  assert.equal(override.command, bin)
  assert.deepEqual(override.args(5555), ['--port', '5555'])
  const normal = resolveSidecarCommand(desktop, {})
  assert.equal(normal.command, 'uv')
  assert.deepEqual(normal.args(5555), [
    'run',
    '--project',
    path.join(desktop, '..', 'sidecar'),
    'python',
    '-m',
    'jarvis',
    '--port',
    '5555'
  ])
})
