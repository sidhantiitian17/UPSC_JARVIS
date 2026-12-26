import type { components } from '@jarvis/shared'

export type Cover = components['schemas']['CoverOut']
export type CoverNode = components['schemas']['CoverNode']
export type CoverTree = Map<string | null, CoverNode[]>
type Item = { node: CoverNode; depth: number }
export type ReviewLine = { line: CoverNode; paper: CoverNode; items: Item[] }

export function byParent(nodes: CoverNode[]): CoverTree {
  const found: CoverTree = new Map()
  for (const node of nodes) {
    const siblings = found.get(node.parent_id)
    if (siblings) siblings.push(node)
    else found.set(node.parent_id, [node])
  }
  return found
}

const EXAM_ORDER = ['pre', 'csat', 'essay', 'gs1', 'gs2', 'gs3', 'gs4', 'soc1', 'soc2']

/** The papers as the examination has them: Prelims, then Essay, General Studies and the optional. */
export function papersInOrder(nodes: CoverNode[]): CoverNode[] {
  const place = (n: CoverNode): number => {
    const at = EXAM_ORDER.indexOf(n.id)
    return at < 0 ? EXAM_ORDER.length : at
  }
  return nodes.filter((n) => n.parent_id === null).sort((a, b) => place(a) - place(b))
}

/** Every official line with something unreviewed at, under or directly above it, in syllabus order. */
export function linesToReview(nodes: CoverNode[], marked?: ReadonlySet<string>): ReviewLine[] {
  const open = (n: CoverNode): boolean => !n.reviewed && !marked?.has(n.id)
  const children = byParent(nodes)
  const found: ReviewLine[] = []
  const under = (node: CoverNode, depth: number): Item[] => [
    ...(open(node) ? [{ node, depth }] : []),
    ...(children.get(node.id) ?? []).flatMap((child) => under(child, depth + 1))
  ]
  const walk = (node: CoverNode, path: CoverNode[]): void => {
    if (!node.line) {
      for (const child of children.get(node.id) ?? []) walk(child, [...path, node])
      return
    }
    // The headings above a line are listed with the first line under them.
    const above = path.filter(open).map((n) => ({ node: n, depth: 0 }))
    const items = [...above, ...under(node, 0)]
    if (items.length) found.push({ line: node, paper: path[0] ?? node, items })
  }
  for (const root of papersInOrder(nodes)) walk(root, [])
  return found
}
