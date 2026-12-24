import { Component, Suspense, type ReactNode } from 'react'
import type { ScreenId } from '@jarvis/shared'
import type { Slot, SlotPosition } from './slot-files'

/** Contains a panel's failure, including a failed import, so the screen stays usable. */
class SlotBoundary extends Component<{ name: string; children: ReactNode }, { failed: boolean }> {
  state = { failed: false }

  static getDerivedStateFromError(): { failed: boolean } {
    return { failed: true }
  }

  render(): ReactNode {
    if (!this.state.failed) return this.props.children
    return (
      <p role="status" className="text-sm text-muted">
        The “{this.props.name.replaceAll('-', ' ')}” panel could not load. The rest of this screen
        still works.
      </p>
    )
  }
}

export function ScreenSlots({
  slots,
  screen,
  children
}: {
  slots: Slot[]
  screen: ScreenId
  children: ReactNode
}): React.JSX.Element {
  const panels = (position: SlotPosition): React.JSX.Element | null => {
    const here = slots.filter((slot) => slot.screen === screen && slot.position === position)
    if (here.length === 0) return null
    return (
      <div className={position === 'top' ? 'mb-6 grid gap-6' : 'mt-6 grid gap-6'}>
        {here.map(({ name, Panel }) => (
          <SlotBoundary key={name} name={name}>
            <Suspense fallback={null}>
              <Panel />
            </Suspense>
          </SlotBoundary>
        ))}
      </div>
    )
  }
  return (
    <>
      {panels('top')}
      {children}
      {panels('bottom')}
    </>
  )
}
