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
