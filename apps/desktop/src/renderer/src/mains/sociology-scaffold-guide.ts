import type { Directive } from './directive-guide'

export type SociologyPaper = 'I' | 'II'
export type Notes = {
  concept: string
  argument: string
  counterpoint: string
  context: string
  conclusion: string
}

export const EMPTY_NOTES: Notes = {
  concept: '',
  argument: '',
  counterpoint: '',
  context: '',
  conclusion: ''
}

export const SECTIONS = [
  ['concept', 'Concept'],
  ['argument', 'Theorist or argument'],
  ['counterpoint', 'Counterpoint'],
  ['context', 'Indian context'],
  ['conclusion', 'Conclusion']
] as const satisfies readonly (readonly [keyof Notes, string])[]

/** Writing questions only, never facts, names or source claims. */
export function scaffoldGuidance(directive: Directive | '', paper: SociologyPaper): Notes {
  const context =
    paper === 'II'
      ? 'Indian context: identify the institution, social group, place or period relevant to the question. Use an example from your own source.'
      : 'Include an Indian context only if relevant to the question; explain why it illustrates or limits your argument.'
  const prompts: Notes = {
    concept:
      'Define the terms you need, in your own words, and identify the scope of the question.',
    argument:
      'State your sociological argument. Attribute a theorist only where you can support the attribution from your sources.',
    counterpoint:
      'Identify an important limitation, alternative explanation or boundary of your argument.',
    context,
    conclusion:
      'Bring your reasoning back to the question without introducing an unsupported new claim.'
  }
  switch (directive) {
    case 'Compare':
    case 'Contrast':
    case 'Compare and contrast':
      return {
        ...prompts,
        concept: 'Define both concepts or approaches and identify a common basis of comparison.',
        argument:
          'Compare the two views using the same dimensions. Include theorists only where you can check the attribution.',
        counterpoint:
          'Identify important similarities, differences or limits that complicate your comparison.',
        conclusion: 'Explain the sociological significance of the comparison for the question.'
      }
    case 'Critically examine':
    case 'Evaluate':
    case 'Assess':
      return {
        ...prompts,
        concept: 'State the proposition and the criteria on which you will judge it.',
        argument:
          'Weigh your available evidence and sociological arguments against those criteria.',
        counterpoint:
          'What objections, trade-offs or limitations change the judgement under your stated criteria?',
        conclusion: 'State a qualified judgement and the grounds on which it rests.'
      }
    case 'Analyse':
    case 'Explain':
    case 'Examine':
      return {
        ...prompts,
        argument:
          'Explain causal mechanisms, social relationships and consequences; distinguish evidence from your interpretation.',
        counterpoint:
          'Consider alternative mechanisms or conditions under which the explanation may not hold.',
        conclusion: 'Synthesize the main relationships rather than only repeating a list.'
      }
    case 'Describe':
    case 'Illustrate':
      return {
        ...prompts,
        argument:
          'Organize the relevant features or examples; explain how each supports the concept.',
        counterpoint: 'Where applicable, identify the limits of the example or description.',
        conclusion: 'Restate what the description or example establishes and no more.'
      }
    case 'Discuss':
    case 'Comment':
    case 'Justify':
      return {
        ...prompts,
        argument:
          'Develop the relevant perspective or position with your reasoning and verifiable source notes.',
        counterpoint:
          'Address a meaningful competing perspective or objection, not simply an opposite assertion.',
        conclusion:
          'Bring the important perspectives together into a reasoned response to the directive.'
      }
    default:
      return prompts
  }
}

/** Only nonempty, owner-written notes are inserted, under fixed neutral headings. */
export function composeSociologyNotes(notes: Notes): string {
  return SECTIONS.flatMap(([key, label]) => {
    const text = notes[key].trim()
    return text ? [`${label}\n${text}`] : []
  }).join('\n\n')
}

export const DRAFT_LIMIT = 16_000

export function sociologyRemaining(previous: string): number {
  return Math.max(0, DRAFT_LIMIT - previous.length - (previous.length ? 2 : 0))
}

/** Recheck capacity inside the actual draft state update, never overwrite. */
export function appendSociologyDraft(previous: string, text: string): string {
  if (!text.trim() || text.length > sociologyRemaining(previous)) return previous
  return previous.length ? `${previous}\n\n${text}` : text
}
