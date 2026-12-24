// Runs once per slot. "band" draws the strip; "background" answers the /pulse command.
const line = (today, progress) =>
  `${today.verifiedMinutesToday} verified min today, ${today.dueCards} cards due, ` +
  `${progress.streak}-day streak`

async function read() {
  const [today, progress] = await Promise.all([jarvis.study.today(), jarvis.study.progress()])
  return { today, progress }
}

jarvis.start(({ slot }) => {
  if (slot !== 'band') return
  const text = jarvis.el('span', {}, 'Reading today…')
  const review = jarvis.el('button', { onclick: () => jarvis.navigate('today') }, 'Open Today')
  jarvis.mount(jarvis.el('div', { className: 'pulse' }, text, review))
  const refresh = async () => {
    try {
      const { today, progress } = await read()
      text.textContent = line(today, progress)
    } catch (error) {
      text.textContent = `Study numbers are unavailable (${error.message})`
    }
  }
  setInterval(refresh, 60_000)
  return refresh()
})

jarvis.on('command', async () => {
  const { today, progress } = await read()
  await jarvis.toast(line(today, progress))
})
