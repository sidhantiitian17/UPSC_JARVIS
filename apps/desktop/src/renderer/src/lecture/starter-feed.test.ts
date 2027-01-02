import { expect, it } from 'vitest'
import { durationSeconds, keepStarter, mixStarter } from './starter-feed'
import type { PlayerResult } from '@jarvis/shared'

const result = (videoId: string, title: string, duration = '42:10'): PlayerResult => ({
  source: 'youtube',
  videoId,
  title,
  channel: 'Study Channel',
  duration
})

it('keeps study and motivation, leaves out distracting and irrelevant titles', () => {
  const kept = keepStarter(
    [
      result('lecture0001', 'Indian Polity UPSC lecture: Fundamental Rights'),
      result('motivat0001', 'UPSC topper strategy and study plan'),
      result('prank000001', 'UPSC topper comedy roast prank'),
      result('vlog0000001', 'Day in my life vlog'),
      result('song0000001', 'Best Bollywood song 2026'),
      result('random00001', 'Amazing places you must see')
    ],
    'Polity',
    false
  )
  expect(kept.map((item) => item.videoId)).toEqual(['lecture0001', 'motivat0001'])
})

it('keeps Shorts-length videos out only while the Shorts setting is off', () => {
  const short = [result('short000001', 'UPSC Polity revision', '2:59')]
  expect(keepStarter(short, 'Polity', false)).toEqual([])
  expect(keepStarter(short, 'Polity', true)).toHaveLength(1)
  // Unknown length is kept here; the player reads the real length before opening.
  expect(keepStarter([result('lecture0001', 'UPSC lecture', '')], 'Polity', false)).toHaveLength(1)
})

it('reads durations and mixes topics without repeats', () => {
  expect(durationSeconds('3:00')).toBe(180)
  expect(durationSeconds('1:02:03')).toBe(3723)
  expect(durationSeconds('LIVE')).toBeNull()
  const a = keepStarter([result('aaaaaaaaaaa', 'UPSC lecture A')], 'Polity', false)
  const b = keepStarter(
    [result('aaaaaaaaaaa', 'UPSC lecture A again'), result('bbbbbbbbbbb', 'UPSC lecture B')],
    'Economy',
    false
  )
  expect(mixStarter([a, b]).map((item) => item.videoId)).toEqual(['aaaaaaaaaaa', 'bbbbbbbbbbb'])
})

it('drops repeats and malformed video ids', () => {
  const kept = keepStarter(
    [
      result('lecture0001', 'UPSC lecture one'),
      result('lecture0001', 'UPSC lecture one again'),
      result('bad id!', 'UPSC lecture two')
    ],
    'Polity',
    false
  )
  expect(kept.map((item) => item.title)).toEqual(['UPSC lecture one'])
})
