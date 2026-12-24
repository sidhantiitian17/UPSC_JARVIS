const KEY = 'notes'
const load = async () => (await jarvis.storage.get(KEY)) ?? []

async function add(text) {
  const clean = text.trim().slice(0, 200)
  if (!clean) return false
  await jarvis.storage.set(KEY, [...(await load()), clean].slice(-50))
  return true
}

jarvis.start(async ({ slot }) => {
  if (slot === 'background') return
  const { el } = jarvis
  const list = el('ul', {})
  const input = el('input', { placeholder: 'Add a note', ariaLabel: 'New note', maxLength: 200 })
  // Forms are blocked in the sandbox, so listen for Enter instead of a submit event.
  input.addEventListener('keydown', async (event) => {
    if (event.key === 'Enter' && (await add(input.value))) input.value = ''
  })
  jarvis.mount(input, list)

  const draw = async () => {
    const notes = await load()
    const row = (note, index) => {
      const remove = async () => {
        const rest = (await load()).filter((_, i) => i !== index)
        await jarvis.storage.set(KEY, rest)
      }
      return el('li', {}, note, ' ', el('button', { onclick: remove }, 'Done'))
    }
    list.replaceChildren(...notes.map(row))
  }
  jarvis.on('storage', draw) // fires in every slot of this mod after a save
  await draw()
})

jarvis.on('command', async ({ args }) => {
  await jarvis.toast((await add(args)) ? 'Note added.' : 'Write the note after /note.')
})
