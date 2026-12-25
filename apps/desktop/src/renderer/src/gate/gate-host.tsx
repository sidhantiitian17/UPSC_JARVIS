/* eslint-disable react-refresh/only-export-components -- the provider and its hook belong together */
import {
  createContext,
  useCallback,
  useContext,
  useEffect,
  useLayoutEffect,
  useMemo,
  useRef,
  useState
} from 'react'
import { useLocation, useNavigate } from 'react-router-dom'
import { getAwaitingGate } from '../api/client'
import type { CheckedPassage } from '../reader/checked-source'
import { EarlyApplication } from './early-application'
import { GateView, type GateClose } from './gate-view'
import { PrivacyDeleteDialog, type PrivacyDeleteRequest } from '../privacy/privacy-delete-dialog'

type OpenArgs = { sessionId: number; documentId: number }
type ReaderRequest = { documentId: number; page: number; citation?: CheckedPassage }

type GateApi = {
  openGate: (a: OpenArgs) => void
  requestPrivacyDelete: (request: PrivacyDeleteRequest) => void
  privacyRevision: number
  privacyPending: boolean
  privacyUncertain: boolean
  /** Changes when a gate closes so mounted views can refresh results from the local service. */
  gateRevision: number
  annotationsLocked: boolean
  /** open a book on a page in the Study screen (used by Today's "Continue reading") */
  requestReader: (r: ReaderRequest) => void
  /** set when the owner chose "review page N" after a failed gate; the Study screen consumes it */
  readerRequest: ReaderRequest | null
  clearReaderRequest: (consumed: ReaderRequest) => void
}

const GateContext = createContext<GateApi>({
  openGate: () => undefined,
  requestPrivacyDelete: () => undefined,
  privacyRevision: 0,
  privacyPending: false,
  privacyUncertain: false,
  gateRevision: 0,
  annotationsLocked: false,
  requestReader: () => undefined,
  readerRequest: null,
  clearReaderRequest: () => undefined
})
export const useGate = (): GateApi => useContext(GateContext)

export function GateProvider({ children }: { children: React.ReactNode }): React.JSX.Element {
  const navigate = useNavigate()
  const location = useLocation()
  const priorPath = useRef(location.pathname)
  const [open, setOpen] = useState<OpenArgs | null>(null)
  const [privacy, setPrivacy] = useState<PrivacyDeleteRequest | null>(null)
  const [privacyBusy, setPrivacyBusy] = useState(false)
  const [privacyRevision, setPrivacyRevision] = useState(0)
  const [privacyUncertain, setPrivacyUncertain] = useState(false)
  const privacyRequest = useRef<PrivacyDeleteRequest | null>(null)
  const pendingDeletion = useRef(false)
  const gateOpen = useRef(false)
  const privacyOpener = useRef<HTMLElement | null>(null)
  const [checkingGate, setCheckingGate] = useState(true)
  const [gateRevision, setGateRevision] = useState(0)
  const [readerRequest, setReaderRequest] = useState<ReaderRequest | null>(null)
  const background = useRef<HTMLDivElement>(null)
  const priorFocus = useRef<HTMLElement | null>(null)
  const restorePending = useRef(false)
  const restoreMain = useRef(false)
  const openGate = useCallback((args: OpenArgs) => {
    const active = document.activeElement
    if (privacyRequest.current) {
      priorFocus.current = privacyOpener.current
    } else if (active instanceof HTMLElement && background.current?.contains(active)) {
      priorFocus.current = active
    }
    gateOpen.current = true
    restorePending.current = false
    privacyRequest.current = null
    privacyOpener.current = null
    setPrivacy(null)
    setOpen(args)
  }, [])
  useLayoutEffect(() => {
    if (open || privacy || !restorePending.current) return
    restorePending.current = false
    const previous = priorFocus.current
    priorFocus.current = null
    const root = background.current
    if (
      !restoreMain.current &&
      previous?.isConnected &&
      root?.contains(previous) &&
      !previous.matches(':disabled') &&
      !previous.closest('[inert], [hidden]')
    ) {
      previous.focus()
      if (document.activeElement === previous) return
    }
    const main = root?.querySelector<HTMLElement>('#main-content') ?? root
    main?.focus()
  }, [open, privacy])
  const requestPrivacyDelete = useCallback((request: PrivacyDeleteRequest) => {
    if (gateOpen.current || privacyRequest.current || pendingDeletion.current) return
    const active = document.activeElement
    privacyOpener.current =
      active instanceof HTMLElement && background.current?.contains(active) ? active : null
    const exact = { ...request }
    privacyRequest.current = exact
    setPrivacy(exact)
  }, [])
  const closePrivacy = useCallback((request: PrivacyDeleteRequest) => {
    if (privacyRequest.current !== request || pendingDeletion.current) return
    priorFocus.current = privacyOpener.current
    privacyOpener.current = null
    restorePending.current = true
    restoreMain.current = false
    privacyRequest.current = null
    setPrivacy(null)
  }, [])
  useLayoutEffect(() => {
    if (priorPath.current === location.pathname) return
    priorPath.current = location.pathname
    // If an external navigation supersedes an unconfirmed request, dismiss it.
    const request = privacyRequest.current
    if (request && !pendingDeletion.current) closePrivacy(request)
  }, [location.pathname, closePrivacy])
  const confirmPrivacy = useCallback(
    async (request: PrivacyDeleteRequest): Promise<void> => {
      if (gateOpen.current || privacyRequest.current !== request || pendingDeletion.current) return
      pendingDeletion.current = true
      setPrivacyBusy(true)
      let confirmed = false
      try {
        confirmed = await request.onConfirm(request.id)
      } catch {
        // The transport may have applied the deletion before the reply was lost.
        // Publish unknown outcome and require a fresh summary, never auto-retry.
      } finally {
        pendingDeletion.current = false
        setPrivacyUncertain(!confirmed)
        setPrivacyRevision((revision) => revision + 1)
        setPrivacyBusy(false)
        // A recall gate may have superseded the dialog while the already-authorized
        // deletion was in flight. Never cancel an admitted request or steal gate focus.
        if (privacyRequest.current === request && !gateOpen.current) closePrivacy(request)
      }
    },
    [closePrivacy]
  )

  const clearReaderRequest = useCallback((consumed: ReaderRequest) => {
    setReaderRequest((current) => (current === consumed ? null : current))
  }, [])

  // A gate that was never finished (app closed mid-quiz) reopens on the next launch.
  useEffect(() => {
    let alive = true
    getAwaitingGate()
      .then((s) => {
        if (!alive) return
        if (s) openGate({ sessionId: s.id, documentId: s.document_id })
        setCheckingGate(false)
      })
      .catch(() => undefined) // annotation access remains locked until a fresh successful check
    return () => {
      alive = false
    }
  }, [openGate])

  const close = useCallback(
    (r?: GateClose) => {
      gateOpen.current = false
      restorePending.current = true
      restoreMain.current = Boolean(r?.openPage)
      setOpen(null)
      setGateRevision((revision) => revision + 1)
      if (r?.openPage) {
        setReaderRequest(r.openPage)
        navigate('/study')
      }
    },
    [navigate]
  )

  const api = useMemo<GateApi>(
    () => ({
      openGate,
      requestPrivacyDelete,
      privacyRevision,
      privacyPending: privacyBusy,
      privacyUncertain,
      gateRevision,
      annotationsLocked: checkingGate || Boolean(open || privacy) || privacyBusy,
      requestReader: (r) => {
        setReaderRequest(r)
        navigate('/study')
      },
      readerRequest,
      clearReaderRequest
    }),
    [
      openGate,
      requestPrivacyDelete,
      privacyRevision,
      privacyBusy,
      privacyUncertain,
      gateRevision,
      readerRequest,
      clearReaderRequest,
      navigate,
      checkingGate,
      open,
      privacy
    ]
  )

  return (
    <GateContext.Provider value={api}>
      <EarlyApplication />
      <div ref={background} inert={Boolean(open || privacy)} className="h-full" tabIndex={-1}>
        {children}
      </div>
      {!open && privacy && (
        <PrivacyDeleteDialog
          request={privacy}
          busy={privacyBusy}
          onCancel={() => closePrivacy(privacy)}
          onConfirm={() => void confirmPrivacy(privacy)}
        />
      )}
      {open && (
        <GateView
          key={open.sessionId}
          sessionId={open.sessionId}
          documentId={open.documentId}
          onClose={close}
        />
      )}
    </GateContext.Provider>
  )
}
