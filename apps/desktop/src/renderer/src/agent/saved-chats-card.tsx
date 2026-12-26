import { useState } from 'react'
import type { components } from '@jarvis/shared'
import { api, deletePrivacyCategory, getPrivacy } from '../api/client'
import { Button } from '../components/ui/button'
import { Card } from '../components/ui/card'
import { useGate } from '../gate/gate-host'
import { download } from '../lib/download'

type Schemas = components['schemas']

/** What the owner can do with every saved chat at once. */
export function SavedChatsCard(): React.JSX.Element {
  const { requestPrivacyDelete, privacyPending } = useGate()
  const [busy, setBusy] = useState(false)
  const [said, setSaid] = useState<string | null>(null)

  const work = async (job: () => Promise<string | null>, failed: string): Promise<void> => {
    setBusy(true)
    setSaid(null)
    try {
      setSaid(await job())
    } catch {
      setSaid(failed)
    } finally {
      setBusy(false)
    }
  }
  const exportAll = async (): Promise<string> => {
    const out = await api<Schemas['ChatsExport']>('GET', '/agent/chats/export')
    if (out.chats === 0) return 'There are no saved chats yet.'
    download(out.filename, [out.text], 'text/markdown;charset=utf-8')
    return `${out.chats} ${out.chats === 1 ? 'chat' : 'chats'} written to one file.`
  }
  /** The same dialog and rules as under Privacy. */
  const askToDelete = async (): Promise<string | null> => {
    const found = (await getPrivacy()).categories.find((item) => item.id === 'agent_chats')
    if (!found || found.count === 0) return 'There are no saved chats yet.'
    requestPrivacyDelete({
      id: found.id,
      title: found.title,
      count: found.count,
      warning: found.warning,
      onConfirm: async () => {
        try {
          await deletePrivacyCategory(found.id)
          setSaid('All saved chats and their files were deleted.')
          return true
        } catch {
          setSaid('It is not certain that the chats were deleted. Look under Privacy.')
          return false
        }
      }
    })
    return null
  }

  return (
    <Card className="flex flex-col gap-3">
      <h3 className="text-xl font-semibold">Saved chats</h3>
      <p className="text-sm text-muted">
        Every chat and attached file stays in this app, whichever AI answered. They are part of your
        study backup.
      </p>
      <div className="flex flex-wrap gap-2">
        <Button
          disabled={busy}
          onClick={() => void work(exportAll, 'The chats could not be saved as a file.')}
        >
          Save all chats as one file
        </Button>
        <Button
          variant="danger"
          disabled={busy || privacyPending}
          onClick={() => void work(askToDelete, 'The saved chats could not be counted.')}
        >
          Delete all chats
        </Button>
      </div>
      {said && (
        <p role="status" className="text-sm">
          {said}
        </p>
      )}
    </Card>
  )
}
