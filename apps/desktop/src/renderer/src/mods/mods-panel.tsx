import { useRef, useState } from 'react'
import { api } from '../api/client'
import { Button } from '../components/ui/button'
import { Card } from '../components/ui/card'
import { ThemeDesign, ThemeSummary } from './theme-design'
import { validTheme, sameTheme, type Theme, type ThemePatch } from './theme-design-contract'
import { readLocale, type Locale } from '../i18n/catalogue'
import { useLocale } from '../i18n/locale-context'
import { MODS_MESSAGES, type ModsMessageKey } from '../i18n/screens/mods'
import { screenText } from '../i18n/screens/types'

type Profile = {
  today_priority: 'balanced' | 'plan-first' | 'review-first'
  reader_default_zoom: 'fit' | '100' | '125'
  reader_density: 'comfortable' | 'compact'
  theme: Theme | null
  locale?: Locale
}
type Proposal = {
  nonce: string
  digest: string
  kind: 'patch' | 'reset' | 'undo'
  origin: 'owner-local' | 'paired-agent'
  before: Profile
  after: Profile
  expected_revision: string | null
  expires_at: string
}
type State = {
  profile: Profile
  revision: string | null
  can_undo: boolean
  pending: Proposal | null
}
type Recovery = { available: boolean; fingerprint: string | null }
const defaults: Profile = {
  today_priority: 'balanced',
  reader_default_zoom: 'fit',
  reader_density: 'comfortable',
  theme: null,
  locale: 'en'
}
const commands =
  /^\/mods (?:today (?:balanced|plan-first|review-first)|zoom (?:fit|100|125)|density (?:comfortable|compact)|theme (?:dark|black|light|legacy)|font (?:inter|system|noto|source-serif|mono)|text-scale (?:100|112|125|150|175|200)|locale (?:en|hi)|reset|undo)$/

function validProfile(value: Profile): boolean {
  return (
    !!value &&
    ['balanced', 'plan-first', 'review-first'].includes(value.today_priority) &&
    ['fit', '100', '125'].includes(value.reader_default_zoom) &&
    ['comfortable', 'compact'].includes(value.reader_density) &&
    validTheme(value.theme) &&
    (value.locale === undefined || value.locale === 'en' || value.locale === 'hi')
  )
}
function sameProfile(a: Profile, b: Profile): boolean {
  return (
    a.today_priority === b.today_priority &&
    a.reader_default_zoom === b.reader_default_zoom &&
    a.reader_density === b.reader_density &&
    sameTheme(a.theme, b.theme) &&
    readLocale(a.locale) === readLocale(b.locale)
  )
}
function validProposal(proposal: Proposal, state: State): boolean {
  return (
    !!proposal &&
    validProfile(proposal.before) &&
    validProfile(proposal.after) &&
    sameProfile(proposal.before, state.profile) &&
    proposal.expected_revision === state.revision &&
    /^[a-f0-9]{32}$/.test(proposal.nonce) &&
    /^[a-f0-9]{64}$/.test(proposal.digest) &&
    ['patch', 'reset', 'undo'].includes(proposal.kind) &&
    (proposal.origin === 'owner-local' ||
      (proposal.origin === 'paired-agent' &&
        proposal.kind === 'patch' &&
        readLocale(proposal.before.locale) === readLocale(proposal.after.locale))) &&
    Number.isFinite(Date.parse(proposal.expires_at))
  )
}

function ProfileTable({ value }: { value: Profile }): React.JSX.Element {
  const { locale } = useLocale()
  const msg = (key: ModsMessageKey): string => screenText(MODS_MESSAGES, locale, key)
  return (
    <div className="space-y-2">
      <dl className="grid grid-cols-[auto_1fr] gap-x-4 gap-y-1 text-sm">
        <dt className="text-muted">{msg('todayPriority')}</dt>
        <dd>{value.today_priority}</dd>
        <dt className="text-muted">{msg('readerZoom')}</dt>
        <dd>{value.reader_default_zoom}</dd>
        <dt className="text-muted">{msg('readerDensity')}</dt>
        <dd>{value.reader_density}</dd>
        <dt className="text-muted">{msg('coreLanguage')}</dt>
        <dd>{readLocale(value.locale) === 'hi' ? <span lang="hi">हिन्दी</span> : 'English'}</dd>
      </dl>
      <ThemeSummary theme={value.theme} />
    </div>
  )
}

export function ModsPanel({
  chatMode = false,
  initialCommand = ''
}: { chatMode?: boolean; initialCommand?: string } = {}): React.JSX.Element {
  const { locale } = useLocale()
  const msg = (key: ModsMessageKey, vars?: Record<string, string | number>): string =>
    screenText(MODS_MESSAGES, locale, key, vars)
  const [state, setState] = useState<State | null>(null)
  const [command, setCommand] = useState(initialCommand)
  const [approved, setApproved] = useState(false)
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState('')
  const [recovery, setRecovery] = useState<Recovery | null>(null)
  const [recoveryApproved, setRecoveryApproved] = useState(false)
  const pending = useRef(false)
  async function run(work: () => Promise<void>): Promise<void> {
    if (pending.current) return
    pending.current = true
    setBusy(true)
    setError('')
    setApproved(false)
    setRecovery(null)
    setRecoveryApproved(false)
    try {
      await work()
    } catch {
      setError(msg('errorVerify'))
      setState(null)
    } finally {
      pending.current = false
      setBusy(false)
    }
  }
  function save(next: State): void {
    if (
      !next ||
      !validProfile(next.profile) ||
      (next.revision !== null && !/^[a-f0-9]{32}$/.test(next.revision)) ||
      typeof next.can_undo !== 'boolean' ||
      (next.pending !== null && !validProposal(next.pending, next))
    )
      throw Error('Invalid mods response')
    setState(next)
  }
  const refresh = (): void => {
    void run(async () => save(await api<State>('GET', '/mods')))
  }
  const checkRecovery = (): void => {
    if (!error || state) return
    void run(async () => {
      const next = await api<Recovery>('GET', '/mods/recovery')
      if (
        !next ||
        typeof next.available !== 'boolean' ||
        (next.available
          ? typeof next.fingerprint !== 'string' || !/^[a-f0-9]{64}$/.test(next.fingerprint)
          : next.fingerprint !== null)
      )
        throw Error('Invalid recovery preview')
      setRecovery(next)
    })
  }
  const recover = (): void => {
    if (!recovery?.available || !recovery.fingerprint || !recoveryApproved) return
    const fingerprint = recovery.fingerprint
    void run(async () => {
      const next = await api<State>('POST', '/mods/recovery', { fingerprint, confirmed: true })
      if (
        !next ||
        !validProfile(next.profile) ||
        !sameProfile(next.profile, defaults) ||
        next.revision === null ||
        next.can_undo !== false ||
        next.pending !== null
      )
        throw Error('Invalid recovery result')
      save(next)
      window.dispatchEvent(new Event('jarvis:mods-changed'))
    })
  }
  const supportedInput = chatMode
    ? command.trim().length > 0 && command.trim().length <= 80
    : commands.test(command.trim())
  const propose = (): void => {
    if (!state || state.pending || !supportedInput) return
    void run(async () => {
      let proposal: Proposal
      try {
        proposal = await api<Proposal>('POST', '/mods/propose', {
          command: command.trim(),
          expected_revision: state.revision
        })
      } catch (failure) {
        if (failure instanceof Error && 'status' in failure && failure.status === 422) {
          setError(msg('errorUnsupported'))
          return
        }
        throw failure
      }
      if (!validProposal(proposal, state)) throw Error('Invalid proposal')
      setState({ ...state, pending: proposal })
    })
  }
  const proposeTheme = (theme: ThemePatch): void => {
    if (!state || state.pending) return
    void run(async () => {
      let proposal: Proposal
      try {
        proposal = await api<Proposal>('POST', '/mods/propose/patch', {
          patch: { theme },
          expected_revision: state.revision
        })
      } catch (failure) {
        if (failure instanceof Error && 'status' in failure && failure.status === 422) {
          setError(msg('errorVisualDesign'))
          return
        }
        throw failure
      }
      if (!validProposal(proposal, state)) throw Error('Invalid theme proposal')
      setState({ ...state, pending: proposal })
    })
  }
  const proposeLocale = (nextLocale: Locale): void => {
    if (!state || state.pending || nextLocale === readLocale(state.profile.locale)) return
    void run(async () => {
      const proposal = await api<Proposal>('POST', '/mods/propose/patch', {
        patch: { locale: nextLocale },
        expected_revision: state.revision
      })
      if (
        !validProposal(proposal, state) ||
        proposal.origin !== 'owner-local' ||
        !sameProfile(proposal.after, { ...state.profile, locale: nextLocale })
      )
        throw Error('Invalid locale proposal')
      setState({ ...state, pending: proposal })
    })
  }
  const resolve = (confirm: boolean): void => {
    if (!state?.pending || (confirm && !approved)) return
    const { nonce, digest, after, before } = state.pending
    void run(async () => {
      const next = await api<State>('POST', confirm ? '/mods/confirm' : '/mods/reject', {
        nonce,
        digest,
        ...(confirm ? { confirmed: true } : {})
      })
      if (
        !next ||
        next.pending !== null ||
        !validProfile(next.profile) ||
        !sameProfile(next.profile, confirm ? after : before)
      )
        throw Error('Invalid resolution')
      save(next)
      if (confirm) window.dispatchEvent(new Event('jarvis:mods-changed'))
    })
  }
  return (
    <Card className="space-y-3" lang={locale}>
      <h3 className="text-xl font-semibold">
        {chatMode ? msg('headingChat') : msg('headingMods')}
      </h3>
      <p className="text-sm text-muted">{msg('intro')}</p>
      <Button disabled={busy} onClick={refresh}>
        {state ? msg('refreshMods') : msg('openMods')}
      </Button>
      {error && (
        <>
          <p role="alert" className="text-danger text-sm">
            {error}
          </p>
          {!state && (
            <Button disabled={busy} onClick={checkRecovery}>
              {msg('checkRecovery')}
            </Button>
          )}
        </>
      )}
      {recovery &&
        (recovery.available ? (
          <section
            aria-label={msg('recoveryHeading')}
            className="space-y-3 rounded border border-line p-3"
          >
            <h4 className="font-semibold">{msg('recoveryHeading')}</h4>
            <p className="text-sm">{msg('recoveryBody')}</p>
            <ProfileTable value={defaults} />
            <label className="flex gap-2 text-sm">
              <input
                type="checkbox"
                checked={recoveryApproved}
                disabled={busy}
                onChange={(event) => setRecoveryApproved(event.currentTarget.checked)}
              />
              {msg('recoveryApprove')}
            </label>
            <Button disabled={busy || !recoveryApproved} onClick={recover}>
              {msg('recoveryButton')}
            </Button>
          </section>
        ) : (
          <p role="status" className="text-sm">
            {msg('recoveryNone')}
          </p>
        ))}
      {state && (
        <>
          <ProfileTable value={state.profile} />
          {!state.pending && (
            <section className="space-y-2" aria-label={msg('coreLanguage')}>
              <h4 className="font-semibold">
                {locale === 'hi' ? (
                  msg('coreLanguage')
                ) : (
                  <>
                    Core controls language / <span lang="hi">मुख्य नियंत्रणों की भाषा</span>
                  </>
                )}
              </h4>
              <p className="text-xs text-muted">{msg('coreLanguageBody')}</p>
              <div className="flex flex-wrap gap-2">
                <Button
                  disabled={busy || readLocale(state.profile.locale) === 'en'}
                  onClick={() => proposeLocale('en')}
                >
                  {msg('previewEnglish')}
                </Button>
                <Button
                  disabled={busy || readLocale(state.profile.locale) === 'hi'}
                  onClick={() => proposeLocale('hi')}
                >
                  {msg('previewHindi')} <span lang="hi">(हिन्दी)</span>
                </Button>
              </div>
            </section>
          )}
          {!state.pending && (
            <ThemeDesign
              key={state.revision ?? 'legacy'}
              theme={state.profile.theme}
              busy={busy}
              onPreview={proposeTheme}
            />
          )}
          {!state.pending && (
            <form
              className="space-y-2"
              onSubmit={(event) => {
                event.preventDefault()
                propose()
              }}
            >
              <label className="block text-sm">
                {chatMode ? msg('labelChatRequest') : msg('labelCommand')}
                <input
                  className="block w-full rounded border border-line bg-app-bg p-2"
                  value={command}
                  onChange={(event) => setCommand(event.currentTarget.value)}
                  maxLength={80}
                  disabled={busy}
                  placeholder={chatMode ? msg('placeholderChat') : msg('placeholderCommand')}
                />
              </label>
              {chatMode && <p className="text-xs text-muted">{msg('chatHelp')}</p>}
              <p className="text-xs text-muted">{msg('commandHelp')}</p>
              <Button
                type="submit"
                disabled={
                  busy || !supportedInput || (command.trim() === '/mods undo' && !state.can_undo)
                }
              >
                {msg('previewCommand')}
              </Button>
            </form>
          )}
          {state.pending && (
            <section
              aria-label={msg('reviewProposalHeading')}
              className="space-y-3 rounded border border-line p-3"
            >
              <h4 className="font-semibold">{msg('reviewProposalHeading')}</h4>
              <p className="text-sm">
                {state.pending.origin === 'paired-agent' ? msg('originPaired') : msg('originOwner')}
              </p>
              <p className="text-sm">{msg('expiresPrefix', { when: state.pending.expires_at })}</p>
              <div className="grid gap-3 sm:grid-cols-2">
                <div>
                  <p className="font-semibold text-sm">{msg('before')}</p>
                  <ProfileTable value={state.pending.before} />
                </div>
                <div>
                  <p className="font-semibold text-sm">{msg('after')}</p>
                  <ProfileTable value={state.pending.after} />
                </div>
              </div>
              <label className="flex gap-2 text-sm">
                <input
                  type="checkbox"
                  checked={approved}
                  disabled={busy}
                  onChange={(event) => setApproved(event.currentTarget.checked)}
                />
                {msg('approveChanges')}
              </label>
              <div className="flex flex-wrap gap-2">
                <Button disabled={!approved || busy} onClick={() => resolve(true)}>
                  {msg('applyChange')}
                </Button>
                <Button disabled={busy} onClick={() => resolve(false)}>
                  {msg('rejectProposal')}
                </Button>
              </div>
            </section>
          )}
        </>
      )}
    </Card>
  )
}
