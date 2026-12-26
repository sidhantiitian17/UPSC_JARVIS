export type DiagramTemplateId = 'flowchart' | 'hub' | 'comparison' | 'timeline'
export type DiagramIntent = 'sequence' | 'dimensions' | 'comparison' | 'chronology'

const SUGGESTIONS: Record<DiagramIntent, { template: DiagramTemplateId; reason: string }> = {
  sequence: {
    template: 'flowchart',
    reason: 'The answer must show causes or steps leading to an outcome.'
  },
  dimensions: {
    template: 'hub',
    reason: 'The answer must group distinct dimensions around one issue.'
  },
  comparison: {
    template: 'comparison',
    reason: 'The answer must weigh options against shared criteria.'
  },
  chronology: {
    template: 'timeline',
    reason: 'The answer must show how something changed over time.'
  }
}

export function suggestDiagram(intent: DiagramIntent): {
  template: DiagramTemplateId
  reason: string
} {
  return SUGGESTIONS[intent]
}
