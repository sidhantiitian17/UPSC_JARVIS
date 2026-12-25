import { Component, type ErrorInfo, type ReactNode } from 'react'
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
}

/**
 * Isolates rendering errors for a single screen or slot panel so the rest of the app
 * keeps working, logs sanitized details locally, and lets the user retry cleanly.
 */
export class ErrorBoundary extends Component<Props, State> {
  state: State = { failed: false, attempt: 0 }

  static getDerivedStateFromError(): Partial<State> {
    return { failed: true }
  }

  componentDidUpdate(prevProps: Props): void {
    if (this.state.failed && prevProps.resetKey !== this.props.resetKey) {
      this.setState({ failed: false, attempt: this.state.attempt + 1 })
    }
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
      return <div key={this.state.attempt}>{this.props.children}</div>
    }
    const label = this.props.name.replaceAll('-', ' ')
    const isSlot = this.props.scope === 'slot'
    return (
      <div
        role={isSlot ? 'status' : 'alert'}
        className="flex flex-col items-start gap-3 rounded-xl border border-line bg-surface p-4 text-sm text-fg"
      >
        <p className="text-muted">
          {isSlot
            ? `The “${label}” panel could not load. The rest of this screen still works.`
            : `The “${label}” screen hit an unexpected error. The rest of the app still works.`}
        </p>
        <Button type="button" variant="secondary" onClick={this.retry}>
          Try again
        </Button>
      </div>
    )
  }
}
