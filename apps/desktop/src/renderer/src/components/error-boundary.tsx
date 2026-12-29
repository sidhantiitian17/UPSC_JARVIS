import { useGlobalTimerText } from '../i18n/screens/global-timer'
import { Component, Fragment, type ErrorInfo, type ReactNode } from 'react'
import type { CrashScope } from '@jarvis/shared/src/ipc-ext/crash-recovery'
import { Button } from './ui/button'

type Props = {
  scope: CrashScope
  name: string
  resetKey?: string
  children: ReactNode
}

type State = {
  failed: boolean
  attempt: number
  lastResetKey?: string
}

/**
 * Isolates rendering errors for a single screen or slot panel so the rest of the app
 * keeps working, logs sanitized details locally, and lets the user retry cleanly.
 */
export class ErrorBoundary extends Component<Props, State> {
  constructor(props: Props) {
    super(props)
    this.state = { failed: false, attempt: 0, lastResetKey: props.resetKey }
  }

  static getDerivedStateFromError(): Partial<State> {
    return { failed: true }
  }

  static getDerivedStateFromProps(props: Props, state: State): Partial<State> | null {
    if (props.resetKey !== state.lastResetKey) {
      return {
        failed: false,
        attempt: state.failed ? state.attempt + 1 : state.attempt,
        lastResetKey: props.resetKey
      }
    }
    return null
  }

  componentDidCatch(error: Error, info: ErrorInfo): void {
    const bridge = (
      window as {
        jarvis?: {
          ext?: {
            'crash-recovery'?: {
              record?: (input: {
                scope: CrashScope
                name: string
                errorName: string
                message: string
                stack?: string
              }) => Promise<void>
            }
          }
        }
      }
    ).jarvis?.ext?.['crash-recovery']
    if (typeof bridge?.record === 'function') {
      void bridge
        .record({
          scope: this.props.scope,
          name: this.props.name,
          errorName: error?.name || 'Error',
          message: error?.message || 'Unknown render error',
          stack: info?.componentStack || error?.stack
        })
        .catch(() => undefined)
    }
  }

  private readonly retry = (): void => {
    this.setState((prev) => ({ failed: false, attempt: prev.attempt + 1 }))
  }

  render(): ReactNode {
    if (!this.state.failed) {
      return <Fragment key={this.state.attempt}>{this.props.children}</Fragment>
    }
    const label = this.props.name.replaceAll('-', ' ')
    const isSlot = this.props.scope === 'slot'
    return <CrashFallback label={label} isSlot={isSlot} retry={this.retry} />
  }
}

function CrashFallback({
  label,
  isSlot,
  retry
}: {
  label: string
  isSlot: boolean
  retry: () => void
}): React.JSX.Element {
  const copy = useGlobalTimerText()
  return (
    <div
      role={isSlot ? 'status' : 'alert'}
      className="flex flex-col items-start gap-3 rounded-xl border border-line bg-surface p-4 text-sm text-fg"
    >
      <p className="text-muted">
        {isSlot ? copy('panelError', { label }) : copy('screenError', { label })}
      </p>
      <Button type="button" variant="secondary" onClick={retry}>
        {copy('retry')}
      </Button>
    </div>
  )
}
