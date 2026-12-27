import { Suspense, type ReactNode } from 'react'
import type { ScreenId } from '@jarvis/shared'
import { ErrorBoundary } from './components/error-boundary'
import { cn } from './lib/utils'
import type { Slot, SlotPosition } from './slot-files'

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
      <div
        className={cn('screen-slot grid gap-6 empty:hidden', position === 'top' ? 'mb-6' : 'mt-6')}
      >
        {here.map(({ name, Panel }) => (
          <ErrorBoundary key={name} scope="slot" name={name}>
            <Suspense fallback={null}>
              <Panel />
            </Suspense>
          </ErrorBoundary>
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
