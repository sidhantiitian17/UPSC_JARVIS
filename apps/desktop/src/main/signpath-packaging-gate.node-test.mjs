import assert from 'node:assert/strict'
import { createRequire } from 'node:module'
import { test } from 'node:test'

const require = createRequire(import.meta.url)
const gate = require('../../build/signpath-packaging-gate.cjs')

test('signpath packaging gate refuses outside the signing workflow', async () => {
  const saved = { ...process.env }
  try {
    delete process.env.GITHUB_ACTIONS
    delete process.env.JARVIS_SIGNPATH_BUILD
    await assert.rejects(() => gate(), /SignPath signing workflow/)

    process.env.GITHUB_ACTIONS = 'true'
    await assert.rejects(() => gate(), /SignPath signing workflow/)

    process.env.JARVIS_SIGNPATH_BUILD = '1'
    delete process.env.GITHUB_ACTIONS
    await assert.rejects(() => gate(), /SignPath signing workflow/)
  } finally {
    process.env = saved
  }
})

test('signpath packaging gate opens only for the explicit workflow flag', async () => {
  const saved = { ...process.env }
  try {
    process.env.GITHUB_ACTIONS = 'true'
    process.env.JARVIS_SIGNPATH_BUILD = '1'
    await gate()
  } finally {
    process.env = saved
  }
})
