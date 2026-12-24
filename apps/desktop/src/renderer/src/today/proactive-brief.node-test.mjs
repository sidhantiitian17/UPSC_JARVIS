import assert from 'node:assert/strict'
import { test } from 'node:test'
import { canDeliver, readFacts, guidance } from './proactive-brief.ts'

const day='2026-12-26'
const facts={
  ended_sessions: 4, source_checked_gate_passes: 2, review_ratings: 8,
  scored_pyq_attempts: 3, mains_submissions: 1, plan_committed: true
}

test('one delivery per day, no hidden, disabled or premature delivery',()=>{
  const due={eligible:true, visible:true, day, delivered:null}
  assert.equal(canDeliver(due),true)
  for(const over of [{eligible:false},{visible:false},{delivered:day},{delivered:'2026-12-27'}])
    assert.equal(canDeliver({...due,...over}),false)
  assert.equal(canDeliver({...due, delivered:'2026-12-25'}),true)
})

test('reject stale, invalid or incomplete facts; exact six facts produce grounded brief',()=>{
  const snapshot={local_date:day,facts}
  assert.deepEqual(readFacts(snapshot,day),facts)
  for(const wrong of [
    {...snapshot,local_date:'2026-12-25'},
    {...snapshot,facts:{...facts,ended_sessions:-1}},
    {...snapshot,facts:{...facts,plan_committed:1}},
    {...snapshot,facts:{...facts,review_ratings:null}},
    {...snapshot,facts:{...facts,unknown:'document title'}}
  ]) assert.equal(readFacts(wrong,day),null)
  const message=guidance(facts)
  for(const text of ['4 ended','2 source-checked','8 review','3 scored PYQ','1 Mains','Plan committed'])
    assert.ok(message.includes(text),text)
  assert.match(guidance({...facts,plan_committed:false}),/Choose a plan/)
})
