export interface EssayReadingSite {
  name: string
  url: string
  section: string
  bestFor: string
  notes: string
}

export const ESSAY_READING_SITES: readonly EssayReadingSite[] = [
  {
    name: 'Aeon',
    url: 'https://aeon.co',
    section: 'Essays',
    bestFor: 'Long-form essays',
    notes: 'Filter by topic (politics, history, etc.)'
  },
  {
    name: 'Psyche',
    url: 'https://psyche.co',
    section: 'Guides',
    bestFor: 'Philosophy & psychology',
    notes: 'Sister website of Aeon'
  },
  {
    name: 'The Marginalian',
    url: 'https://www.themarginalian.org',
    section: 'Search',
    bestFor: 'Philosophers & thinkers',
    notes: 'By Maria Popova; search any thinker for ideas & articles'
  },
  {
    name: '1000-Word Philosophy',
    url: 'https://1000wordphilosophy.com',
    section: 'Essays',
    bestFor: 'Essay & Ethics (GS IV)',
    notes: '~1,000-word essays matching the 1,000–1,200 word UPSC Essay format'
  },
  {
    name: 'The India Forum',
    url: 'https://www.theindiaforum.in',
    section: 'Articles',
    bestFor: 'GS & contemporary references',
    notes: 'Indian society & economy from an Indian perspective'
  }
]

const SOURCE_VIDEO_URL = 'https://www.youtube.com/watch?v=VQ5ZAjaDiSM'

export function EssayReading(): React.JSX.Element {
  return (
    <section
      className="space-y-3 rounded-lg border border-line p-4"
      aria-labelledby="essay-reading-heading"
    >
      <div className="space-y-1">
        <h2 id="essay-reading-heading" className="text-xl font-semibold">
          Essay reading websites
        </h2>
        <p className="text-sm text-muted">
          Curated external sites for UPSC Essay &amp; Ethics reading. Links open in your browser
          only when you click them; nothing is fetched automatically.
        </p>
      </div>
      <div className="overflow-x-auto">
        <table className="w-full border-collapse text-left text-sm">
          <thead>
            <tr className="border-b border-line text-muted">
              <th scope="col" className="py-2 pr-4 font-medium">
                Website
              </th>
              <th scope="col" className="py-2 pr-4 font-medium">
                Section to use
              </th>
              <th scope="col" className="py-2 pr-4 font-medium">
                Best for
              </th>
              <th scope="col" className="py-2 font-medium">
                Key notes
              </th>
            </tr>
          </thead>
          <tbody>
            {ESSAY_READING_SITES.map((site) => (
              <tr key={site.url} className="border-b border-line last:border-b-0">
                <td className="py-2 pr-4 align-top">
                  <a
                    href={site.url}
                    target="_blank"
                    rel="noopener noreferrer"
                    className="font-medium underline underline-offset-4 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-accent"
                  >
                    {site.name}
                  </a>
                </td>
                <td className="py-2 pr-4 align-top">{site.section}</td>
                <td className="py-2 pr-4 align-top">{site.bestFor}</td>
                <td className="py-2 align-top text-muted">{site.notes}</td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>
      <p className="text-xs text-muted">
        Source:{' '}
        <a
          href={SOURCE_VIDEO_URL}
          target="_blank"
          rel="noopener noreferrer"
          className="underline underline-offset-4 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-accent"
        >
          Read this for Essay — UPSC with Akshita
        </a>
      </p>
    </section>
  )
}
