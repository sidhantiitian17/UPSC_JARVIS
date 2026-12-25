import { useEffect, useRef, useState } from 'react'
import { useLocale } from '../i18n/locale-context'
import { MODS_MESSAGES } from '../i18n/screens/mods'
import { screenText } from '../i18n/screens/types'
import { useModHost } from './mod-host-context'
import { parseModCommand } from './mod-packages'

/** Ctrl+K. Text goes to the one mod that owns the command and nowhere else. */
export function ModCommandBar({ onClose }: { onClose: () => void }): React.JSX.Element {
  const { locale } = useLocale()
  const msg = (key: keyof typeof MODS_MESSAGES.en): string =>
    screenText(MODS_MESSAGES, locale, key)
  const { commands, runCommand } = useModHost()
  const [text, setText] = useState('')
  const [problem, setProblem] = useState<string | null>(null)
  const input = useRef<HTMLInputElement>(null)
  useEffect(() => {
    const before = document.activeElement
    input.current?.focus()
    return () => {
      if (before instanceof HTMLElement && before.isConnected) before.focus()
    }
  }, [])
  const word = text.trim().split(/\s/)[0]
  const shown = commands.filter((command) => command.input.startsWith(word || '/'))

  const submit = (): void => {
    const parsed = parseModCommand(text, commands)
    if (!parsed) {
      setProblem(msg('cmdBarNotFound'))
      return
    }
    const refused = runCommand(parsed.command, parsed.args)
    if (refused) setProblem(refused)
    else onClose()
  }

  return (
    <div
      role="dialog"
      aria-label={msg('cmdBarAria')}
      className="fixed top-24 left-1/2 z-50 flex w-[32rem] max-w-[90vw] -translate-x-1/2 flex-col gap-2 rounded-card border border-line bg-surface p-4 shadow-xl"
      onKeyDown={(event) => {
        if (event.key === 'Escape') onClose()
      }}
      onBlur={(event) => {
        if (!event.currentTarget.contains(event.relatedTarget)) onClose()
      }}
    >
      <form
        onSubmit={(event) => {
          event.preventDefault()
          submit()
        }}
      >
        <input
          ref={input}
          aria-label={msg('cmdBarInputAria')}
          autoComplete="off"
          spellCheck={false}
          maxLength={600}
          placeholder={msg('cmdBarPlaceholder')}
          value={text}
          onChange={(event) => {
            setText(event.target.value)
            setProblem(null)
          }}
          className="min-h-10 w-full rounded-lg border border-line bg-surface-2 px-3"
        />
      </form>
      {problem && (
        <p role="alert" className="text-sm text-danger">
          {problem}
        </p>
      )}
      {commands.length === 0 ? (
        <p className="text-sm text-muted">{msg('cmdBarEmpty')}</p>
      ) : (
        <ul className="flex max-h-64 flex-col overflow-auto">
          {shown.map((command) => (
            <li key={command.input}>
              <button
                type="button"
                className="flex min-h-10 w-full items-center gap-3 rounded-lg px-3 text-left text-sm hover:bg-surface-2"
                onClick={() => {
                  setText(`${command.input} `)
                  input.current?.focus()
                }}
              >
                <span className="font-mono">{command.input}</span>
                <span className="text-muted">
                  {command.title} ({command.modName})
                </span>
              </button>
            </li>
          ))}
        </ul>
      )}
    </div>
  )
}
