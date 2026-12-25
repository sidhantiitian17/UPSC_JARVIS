import { render, screen } from '@testing-library/react'
import { describe, expect, it, vi } from 'vitest'
import { LocaleProvider } from './locale-context'
import { OpinionBank } from '../opinions/opinion-bank'
import { StudyLogPanel } from '../study-log/study-log-panel'
import { PrivacyPanel } from '../privacy/privacy-panel'
import { GateView } from '../gate/gate-view'

vi.mock('../api/client', async () => {
  const actual = await vi.importActual<typeof import('../api/client')>('../api/client')
  return {
    ...actual,
    getPrivacy: vi.fn(() => new Promise(() => {})),
    getProgress: vi.fn(() => new Promise(() => {})),
    createGate: vi.fn(() => new Promise(() => {}))
  }
})

vi.mock('../gate/gate-host', () => ({
  useGate: () => ({
    privacyRevision: 0,
    gateRevision: 0,
    privacyPending: false,
    privacyUncertain: false,
    requestPrivacyDelete: vi.fn()
  })
}))

vi.mock('../privacy/backup-panel', () => ({
  BackupPanel: (): null => null
}))
vi.mock('../privacy/database-panel', () => ({
  DatabasePanel: (): null => null
}))
vi.mock('../privacy/full-copy-panel', () => ({
  FullCopyPanel: (): null => null
}))
vi.mock('../privacy/restore-panel', () => ({
  RestorePanel: (): null => null
}))

describe('Hindi UI Wave 1 screen wiring', () => {
  it('renders Hindi copy for OpinionBank', () => {
    render(
      <LocaleProvider locale="hi">
        <OpinionBank />
      </LocaleProvider>
    )
    expect(screen.getByRole('heading', { name: 'निजी विचार बैंक' })).toBeTruthy()
    expect(screen.getByRole('button', { name: 'निजी विचार बैंक खोलें' })).toBeTruthy()
  })

  it('renders Hindi copy for StudyLogPanel', () => {
    render(
      <LocaleProvider locale="hi">
        <StudyLogPanel />
      </LocaleProvider>
    )
    expect(screen.getByRole('heading', { name: 'अध्ययन लॉग' })).toBeTruthy()
    expect(screen.getByRole('button', { name: 'अध्ययन लॉग दिखाएँ' })).toBeTruthy()
  })

  it('renders Hindi copy for PrivacyPanel', () => {
    render(
      <LocaleProvider locale="hi">
        <PrivacyPanel />
      </LocaleProvider>
    )
    expect(screen.getByRole('heading', { name: 'गोपनीयता: क्या सहेजा जाता है' })).toBeTruthy()
    expect(screen.getByRole('heading', { name: 'स्थानीय लेक्चर सूची' })).toBeTruthy()
  })

  it('renders Hindi copy for GateView loading state', () => {
    render(
      <LocaleProvider locale="hi">
        <GateView sessionId={1} documentId={1} onClose={vi.fn()} />
      </LocaleProvider>
    )
    expect(screen.getByRole('dialog', { name: 'स्मरण जाँच' })).toBeTruthy()
    expect(screen.getByRole('status').textContent).toBe('आपके स्मरण प्रश्न तैयार हो रहे हैं…')
  })
})
