import { render, screen } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { webcrypto, createHash } from 'node:crypto'
import { it, expect, vi, afterEach } from 'vitest'
import { MonthlyCompilation } from './monthly-compilation'
import { LocaleProvider } from '../i18n/locale-context'
const month = '2027-01',
  markdown = '# Monthly fictional metadata\n',
  digest = createHash('sha256').update(markdown).digest('hex')
const filename = `JARVIS Monthly CA ${month} ${digest.slice(0, 16)}.md`,
  token = 'a'.repeat(32) + '.' + 'b'.repeat(64)
const fixture = {
  month,
  timezone: 'Asia/Kolkata',
  total: 101,
  urls_withheld: 0,
  markdown,
  digest,
  filename,
  vault_available: true,
  save_token: token,
  expires_at: '2027-01-01T00:05:00Z'
}
afterEach(() => vi.unstubAllGlobals())
function setup(over: object = {}, stale = false): ReturnType<typeof vi.fn> {
  vi.stubGlobal('crypto', webcrypto)
  const api = vi.fn(async ({ method }: { method: string }) =>
    method === 'GET'
      ? { status: 200, body: { ...fixture, ...over } }
      : stale
        ? { status: 409, body: null }
        : { status: 201, body: { filename, digest } }
  )
  vi.stubGlobal('jarvis', { api })
  render(<MonthlyCompilation month={month} />)
  return api
}
it('shows a verified whole-month preview and requires separate explicit save confirmation', async () => {
  const api = setup(),
    user = userEvent.setup()
  expect(api).not.toHaveBeenCalled()
  await user.click(screen.getByRole('button', { name: 'Preview complete month' }))
  expect(await screen.findByLabelText('Complete month Markdown preview')).toHaveValue(markdown)
  expect(screen.getByRole('button', { name: 'Confirm save complete month' })).toBeDisabled()
  await user.click(screen.getByRole('checkbox', { name: /reviewed this exact complete-month/ }))
  await user.click(screen.getByRole('button', { name: 'Confirm save complete month' }))
  await screen.findByText(`Saved new local file: ${filename}.`)
  expect(api).toHaveBeenLastCalledWith({
    method: 'POST',
    path: '/current-affairs/monthly/compilation',
    body: { month, digest, save_token: token, confirmed: true }
  })
  expect(
    screen.queryByRole('button', { name: 'Confirm save complete month' })
  ).not.toBeInTheDocument()
})
it('refuses stale save and clears capability instead of retrying automatically', async () => {
  const api = setup({}, true),
    user = userEvent.setup()
  await user.click(screen.getByRole('button', { name: 'Preview complete month' }))
  await user.click(
    await screen.findByRole('checkbox', { name: /reviewed this exact complete-month/ })
  )
  await user.click(screen.getByRole('button', { name: 'Confirm save complete month' }))
  expect(await screen.findByRole('alert')).toHaveTextContent(`inspect ${filename}`)
  expect(api).toHaveBeenCalledTimes(2)
  expect(
    screen.queryByRole('button', { name: 'Confirm save complete month' })
  ).not.toBeInTheDocument()
})
it('rejects changed bytes rather than showing a fabricated preview', async () => {
  const api = setup({ markdown: 'wrong' })
  await userEvent.click(screen.getByRole('button', { name: 'Preview complete month' }))
  await screen.findByRole('alert')
  expect(api).toHaveBeenCalledTimes(1)
  expect(
    screen.queryByRole('button', { name: 'Confirm save complete month' })
  ).not.toBeInTheDocument()
})

it('without a vault permits local preview but no save capability', async () => {
  const api = setup({ vault_available: false, save_token: null, expires_at: null })
  await userEvent.click(screen.getByRole('button', { name: 'Preview complete month' }))
  await screen.findByLabelText('Complete month Markdown preview')
  expect(screen.getByRole('button', { name: 'Copy complete month' })).toBeEnabled()
  expect(
    screen.queryByRole('button', { name: 'Confirm save complete month' })
  ).not.toBeInTheDocument()
  expect(api).toHaveBeenCalledTimes(1)
})

it('shows how many source URLs were withheld without dropping headlines', async () => {
  setup({ urls_withheld: 2 })
  await userEvent.click(screen.getByRole('button', { name: 'Preview complete month' }))
  expect(await screen.findByText(/2 source URL\(s\) withheld/)).toBeVisible()
  expect(screen.getByLabelText('Complete month Markdown preview')).toHaveValue(markdown)
})

it('rejects an impossible urls_withheld count', async () => {
  setup({ urls_withheld: 102 })
  await userEvent.click(screen.getByRole('button', { name: 'Preview complete month' }))
  await screen.findByRole('alert')
  expect(
    screen.queryByRole('button', { name: 'Confirm save complete month' })
  ).not.toBeInTheDocument()
})

it('switches EN–HI–EN without refetch or altering the exact reviewed vault receipt', async () => {
  vi.stubGlobal('crypto', webcrypto)
  const api = vi.fn(async ({ method }: { method: string }) =>
    method === 'GET' ? { status: 200, body: fixture } : { status: 201, body: { filename, digest } }
  )
  vi.stubGlobal('jarvis', { api })
  const user = userEvent.setup()
  const { rerender } = render(
    <LocaleProvider locale="en">
      <MonthlyCompilation month={month} />
    </LocaleProvider>
  )
  await user.click(screen.getByRole('button', { name: 'Preview complete month' }))
  expect(await screen.findByLabelText('Complete month Markdown preview')).toHaveValue(markdown)
  rerender(
    <LocaleProvider locale="hi">
      <MonthlyCompilation month={month} />
    </LocaleProvider>
  )
  expect(screen.getByLabelText('पूरे महीने का Markdown पूर्वावलोकन')).toHaveValue(markdown)
  expect(screen.getByText(new RegExp(filename.replaceAll('.', '\\.')))).toBeVisible()
  expect(screen.getByRole('button', { name: 'पूरे महीने को सहेजने की पुष्टि करें' })).toBeDisabled()
  expect(api).toHaveBeenCalledTimes(1)
  await user.click(
    screen.getByRole('checkbox', {
      name: /मैंने इस पूरे महीने के ठीक इसी स्नैपशॉट की समीक्षा की है/
    })
  )
  await user.click(screen.getByRole('button', { name: 'पूरे महीने को सहेजने की पुष्टि करें' }))
  expect(await screen.findByText(`नई स्थानीय फ़ाइल सहेजी गई: ${filename}।`)).toBeVisible()
  expect(api).toHaveBeenLastCalledWith({
    method: 'POST',
    path: '/current-affairs/monthly/compilation',
    body: { month, digest, save_token: token, confirmed: true }
  })
  rerender(
    <LocaleProvider locale="en">
      <MonthlyCompilation month={month} />
    </LocaleProvider>
  )
  expect(screen.getByText(`Saved new local file: ${filename}.`)).toBeVisible()
  expect(api).toHaveBeenCalledTimes(2)
})
