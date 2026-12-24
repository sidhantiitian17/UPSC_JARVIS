import { fireEvent, render, screen, waitFor } from '@testing-library/react'
import { MemoryRouter } from 'react-router-dom'
import { expect, it, vi } from 'vitest'
import { api, getSyllabusTree } from '../api/client'
import { TopicCalendar } from './topic-calendar'
vi.mock('../api/client', () => ({
  api: vi.fn(), ApiError: class extends Error {}, getSyllabusTree: vi.fn(async () => [
    { id: 'gs.s', title: 'Polity', kind: 'subject', children: [
      { id: 'gs.m', title: 'Federalism', kind: 'microtheme', children: [] }
    ]}
  ])
}))
it('confirms and displays an exact dated microtheme budget only on explicit action', async () => {
  const draft = {
    day: '2027-01-05', available_minutes: 180, mock_booked_minutes: 30,
    mock_reserved_minutes: 30, mock_over_budget_minutes: 0, review_eligible_now: null,
    review_minutes: 0, study_minutes: 150, unallocated_minutes: 0, status: 'ready',
    topics: [{node_id:'gs.m',title:'Federalism',kind:'microtheme',subject_title:'Polity',minutes:150,coverage_percent:null,target_pages:null,verified_pages:0,source:'draft',reviewed:false,subject_due_today:null}],
    subjects:[{subject_id:'gs.s',title:'Polity',minutes:150}],notes:['Future review eligibility is unknown.'],
    preview_digest:'a'.repeat(64),schedule_revision:'b'.repeat(32),existing_topic_plan:false,
  }
  const call=vi.mocked(api).mockImplementation(async(method,path)=>{
    if(method==='GET')return {revision:'b'.repeat(32),day:'2027-01-05',confirmed_dates:[],saved:null}
    if(path.endsWith('/topic-day')) return draft
    return {revision:'c'.repeat(32),day:draft.day,confirmed_dates:[draft.day],saved:{confirmed_at:'2027-01-04T12:00:00Z',draft}}
  })
  render(<MemoryRouter><TopicCalendar/></MemoryRouter>)
  expect(getSyllabusTree).not.toHaveBeenCalled()
  fireEvent.click(screen.getByRole('button',{name:'Open topic calendar'}))
  const node=await screen.findByRole('checkbox',{name:/Federalism/})
  await waitFor(()=>expect(screen.getByLabelText('Local calendar day')).toBeEnabled())
  fireEvent.change(screen.getByLabelText('Local calendar day'),{target:{value:draft.day}})
  await waitFor(()=>expect(node).toBeEnabled())
  fireEvent.click(node)
  fireEvent.click(await screen.findByRole('button',{name:'Preview topical budget'}))
  const confirm=await screen.findByRole('button',{name:'Confirm topic schedule'})
  expect(call.mock.calls.some(([,path])=>path.endsWith('/confirm'))).toBe(false)
  fireEvent.click(confirm)
  expect(call).toHaveBeenLastCalledWith('POST','/planner/topic-schedule/confirm',{
    day:draft.day, available_minutes:180,node_ids:['gs.m'],preview_digest:draft.preview_digest,
    expected_revision:draft.schedule_revision,confirmed:true,replace_existing:false
  })
  expect(await screen.findByRole('region',{name:'Confirmed topic schedule'})).toBeVisible()
})
