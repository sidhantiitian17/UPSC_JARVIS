type Guide = { aim: string; structure: readonly [string, string, string]; check: string }

export const GUIDES = {
  Discuss: {
    aim: 'Develop a rounded account of the issue, bringing together the important perspectives.',
    structure: [
      'Set the scope and explain why the issue matters.',
      'Organise the main perspectives, with reasons, examples and important limitations.',
      'Bring the perspectives together in a qualified conclusion.'
    ],
    check: 'Did I address the important sides rather than simply list points?'
  },
  'Critically examine': {
    aim: 'Probe the claim or policy and test its assumptions, evidence and limits.',
    structure: [
      'State the claim and define the scope of the examination.',
      'Inspect how it works, supporting evidence, counterexamples and limitations.',
      'Give a reasoned judgement and specify when it might change.'
    ],
    check: 'Did I examine both strengths and weaknesses with reasons?'
  },
  Comment: {
    aim: 'Offer a considered response to the specific statement, not an unrelated general essay.',
    structure: [
      'Briefly put the statement in context.',
      'State a position and support it with relevant reasoning and examples.',
      'Conclude with an appropriately qualified response to the statement.'
    ],
    check: 'Is my position clear, reasoned and directly responsive?'
  },
  Analyse: {
    aim: 'Break the issue into parts and show how those parts relate.',
    structure: [
      'Define the phenomenon and the dimensions to analyse.',
      'Explain mechanisms, causes, relationships and consequences.',
      'Synthesize the most important relationships and limits.'
    ],
    check: 'Did I explain relationships instead of only describing categories?'
  },
  Evaluate: {
    aim: 'Reach a reasoned judgement using evidence and explicit criteria.',
    structure: [
      'Define what success or merit would mean for this question.',
      'Weigh evidence and outcomes against those criteria, including trade-offs.',
      'Deliver a qualified overall judgement grounded in that comparison.'
    ],
    check: 'Can the reader see why my judgement follows from the criteria?'
  },
  Examine: {
    aim: 'Inspect the topic and its relevant components in detail.',
    structure: [
      'Introduce the issue and set boundaries.',
      'Examine the components, evidence and pertinent limitations.',
      'Report the main finding or implication.'
    ],
    check: 'Have I inspected the relevant details rather than repeated the prompt?'
  },
  Explain: {
    aim: 'Make the issue understandable by showing why or how something happens.',
    structure: [
      'Define the relevant idea in precise terms.',
      'Walk through the causes, steps or mechanisms with a fitting example.',
      'Connect the explanation directly to the question.'
    ],
    check: 'Would someone unfamiliar with this issue understand how it works?'
  },
  Assess: {
    aim: 'Judge the extent, significance or effectiveness of the subject.',
    structure: [
      'Identify a clear basis of assessment.',
      'Consider the important evidence, limitations and relative significance.',
      'State the extent of achievement or significance with appropriate caveats.'
    ],
    check: 'Did I state the extent and basis for my judgement?'
  },
  'Compare and contrast': {
    aim: 'Identify meaningful similarities and differences on common dimensions.',
    structure: [
      'Identify both subjects and the basis of comparison.',
      'Compare the same dimensions for both, showing similarities and differences.',
      'Explain the significance of the comparison for the question.'
    ],
    check: 'Did I use common criteria rather than write two disconnected summaries?'
  },
  Compare: {
    aim: 'Set the subjects against one another using the same criteria.',
    structure: [
      'Identify the subjects and appropriate dimensions.',
      'Compare each dimension using concrete points for both.',
      'Summarize the most important similarities or differences.'
    ],
    check: 'Are both subjects covered on the same basis?'
  },
  Contrast: {
    aim: 'Bring out consequential differences between the subjects.',
    structure: [
      'Identify the subjects and relevant dimensions.',
      'Contrast the differences directly, using matching criteria.',
      'Explain why those differences matter in context.'
    ],
    check: 'Are the differences specific and relevant to the question?'
  },
  Describe: {
    aim: 'Present the main characteristics clearly and in a sensible order.',
    structure: [
      'Identify the subject and its scope.',
      'Describe features, sequence or examples in logical groups.',
      'Close with a short synthesis of the defining characteristics.'
    ],
    check: 'Is the description precise and organized?'
  },
  Justify: {
    aim: 'Defend a stated position using relevant support, not assertion alone.',
    structure: [
      'State the position to be justified.',
      'Develop reasons and evidence, considering important objections.',
      'Explain why the position remains defensible, with necessary qualifications.'
    ],
    check: 'Did I support the claim and take meaningful objections seriously?'
  },
  Illustrate: {
    aim: 'Make the idea concrete using accurate, relevant examples.',
    structure: [
      'Briefly define the idea.',
      'Select examples and explain exactly how each demonstrates the idea.',
      'Show what the examples establish, without claiming more than they do.'
    ],
    check: 'Did I connect each example to the concept?'
  }
} satisfies Record<string, Guide>

export type Directive = keyof typeof GUIDES
const ALIASES: Record<string, Directive> = {
  ...Object.fromEntries(Object.keys(GUIDES).map((name) => [name.toLowerCase(), name as Directive])),
  analyze: 'Analyse'
}
const phrases = Object.keys(ALIASES)
  .sort((a, b) => b.length - a.length)
  .map((phrase) => phrase.replaceAll(' ', '\\s+'))
  .join('|')

export function detectDirective(prompt: string): {
  suggestion: Directive | null
  candidates: Directive[]
} {
  const normalize = (word: string): Directive => ALIASES[word.toLowerCase().replace(/\s+/g, ' ')]
  const leading = new RegExp(`^\\s*(${phrases})(?=\\s|[:;,?.!]|$)`, 'i').exec(prompt)
  // Conservative: any additional directive-like word may make the task compound.
  // A literal word match is not a semantic interpretation of the prompt.
  const found = [...prompt.matchAll(new RegExp(`\\b(${phrases})\\b`, 'gi'))]
  const candidates = [...new Set(found.map((match) => normalize(match[1])))]
  return {
    suggestion: leading && found.length === 1 ? normalize(leading[1]) : null,
    candidates
  }
}
