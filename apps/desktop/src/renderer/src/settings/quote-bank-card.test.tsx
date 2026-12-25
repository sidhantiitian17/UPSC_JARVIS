import { fireEvent, render, screen } from '@testing-library/react'
import { beforeEach, describe, expect, it } from 'vitest'
import { QuoteBankCard } from './quote-bank-card'

describe('QuoteBankCard (M12.7, M12.9)', () => {
  beforeEach(() => {
    window.localStorage.clear()
  })

  it('adds quotes as unverified and lets the owner verify and revoke them', () => {
    render(<QuoteBankCard />)
    expect(screen.getByText(/0 verified/)).toBeVisible()

    fireEvent.change(screen.getByLabelText('Quote text'), {
      target: { value: 'Justice, social, economic and political' }
    })
    fireEvent.change(screen.getByLabelText('Quote author'), {
      target: { value: 'Constituent Assembly of India' }
    })
    fireEvent.change(screen.getByLabelText('Source title'), {
      target: { value: 'Constitution of India' }
    })
    fireEvent.change(screen.getByLabelText('Citation'), {
      target: { value: 'Preamble, 1949' }
    })
    fireEvent.change(screen.getByLabelText('Public-domain basis'), {
      target: { value: 'Constitutional text' }
    })
    fireEvent.change(screen.getByLabelText('Source excerpt'), {
      target: { value: 'We secure Justice, social, economic and political to all citizens.' }
    })
    fireEvent.click(screen.getByRole('button', { name: 'Add unverified quote' }))

    expect(screen.getByText(/Unverified/)).toBeVisible()
    expect(screen.getByText(/0 verified/)).toBeVisible()

    fireEvent.click(screen.getByRole('button', { name: 'Verify' }))
    expect(screen.getByText(/Verified for popups/)).toBeVisible()
    expect(screen.getByText(/1 verified/)).toBeVisible()

    fireEvent.click(screen.getByRole('button', { name: 'Revoke' }))
    expect(screen.getByText(/0 verified/)).toBeVisible()
  })

  it('rejects paraphrased quotes that do not match the excerpt verbatim', () => {
    render(<QuoteBankCard />)
    fireEvent.change(screen.getByLabelText('Quote text'), {
      target: { value: 'Not in excerpt' }
    })
    fireEvent.change(screen.getByLabelText('Quote author'), { target: { value: 'Author' } })
    fireEvent.change(screen.getByLabelText('Source title'), { target: { value: 'Title' } })
    fireEvent.change(screen.getByLabelText('Citation'), { target: { value: 'p. 1' } })
    fireEvent.change(screen.getByLabelText('Public-domain basis'), { target: { value: 'PD' } })
    fireEvent.change(screen.getByLabelText('Source excerpt'), {
      target: { value: 'Completely different source passage.' }
    })
    fireEvent.click(screen.getByRole('button', { name: 'Add unverified quote' }))
    expect(screen.getByText('Quote must match the public-domain excerpt verbatim.')).toBeVisible()
  })
})
