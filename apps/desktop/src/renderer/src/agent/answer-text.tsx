import { Fragment, type ReactNode } from 'react'
import { CopyButton } from './copy-button'

/* An AI's answer as text. Only React elements are made from it, never HTML, and an address in it is shown
   as text: what an answer says may come from a book or a page, so it must not offer anything to open. */

const L = '\\p{L}\\p{M}\\p{N}'
const INLINE = new RegExp(
  [
    '`([^`\\n]+)`',
    '\\*\\*(\\S(?:[^\\n]{0,600}?\\S)?)\\*\\*',
    `(?<![${L}*])\\*(?![\\s*])([^*\\n]{1,400})(?<!\\s)\\*(?![${L}*])`,
    `(?<![${L}_])_(?![\\s_])([^_\\n]{1,400})(?<!\\s)_(?![${L}_])`,
    '!?\\[([^\\[\\]\\n]{0,300})\\]\\((https?:\\/\\/[^\\s)]{1,500})\\)'
  ].join('|'),
  'gu'
)

function inline(text: string, depth = 0): ReactNode {
  if (depth > 2) return text
  const out: ReactNode[] = []
  let from = 0
  for (const found of text.matchAll(INLINE)) {
    const [whole, code, strong, star, under, name, address] = found
    out.push(text.slice(from, found.index))
    from = found.index + whole.length
    if (code !== undefined) out.push(<code>{code}</code>)
    else if (strong !== undefined) out.push(<strong>{inline(strong, depth + 1)}</strong>)
    else if (address !== undefined) out.push(name ? `${name} (${address})` : address)
    else out.push(<em>{inline(star ?? under, depth + 1)}</em>)
  }
  out.push(text.slice(from))
  return out.map((part, i) => <Fragment key={i}>{part}</Fragment>)
}

const FENCE = /^\s{0,3}```\s*([\w+#.-]{0,30})\s*$/
const HEADING = /^\s{0,3}(#{1,6})\s+(\S.*?)\s*#*$/
const RULE = /^\s{0,3}(?:-{3,}|\*{3,}|_{3,})\s*$/
const QUOTE = /^\s{0,3}>\s?(.*)$/
const ITEM = /^(\s{0,12})(?:[-*+•]|(\d{1,4})[.)])\s+(\S.*)$/
const DIVIDER = /^\s*\|?\s*:?-{2,}:?\s*(?:\|\s*:?-{2,}:?\s*)*\|?\s*$/

const cells = (row: string): string[] =>
  row
    .trim()
    .replace(/^\||\|$/g, '')
    .split('|')
    .map((cell) => cell.trim())

type Item = { indent: number; start: number | null; text: string }

function List({ items }: { items: Item[] }): React.JSX.Element {
  const { indent, start } = items[0]
  const rows: { text: string; under: Item[] }[] = []
  for (const item of items) {
    const last = rows.at(-1)
    if (last && item.indent > indent + 1) last.under.push(item)
    else rows.push({ text: item.text, under: [] })
  }
  const body = rows.map((row, i) => (
    <li key={i}>
      {inline(row.text)}
      {row.under.length > 0 && <Lists items={row.under} />}
    </li>
  ))
  return start === null ? <ul>{body}</ul> : <ol start={start}>{body}</ol>
}

/** Bullets and numbers right after each other are two lists. */
function Lists({ items }: { items: Item[] }): React.JSX.Element {
  const groups: Item[][] = []
  const base = items[0].indent
  for (const item of items) {
    const group = groups.at(-1)
    const same =
      group && (item.indent > base + 1 || (group[0].start === null) === (item.start === null))
    if (group && same) group.push(item)
    else groups.push([item])
  }
  return (
    <>
      {groups.map((group, i) => (
        <List key={i} items={group} />
      ))}
    </>
  )
}

function blocks(text: string, depth: number): ReactNode[] {
  const lines = text.replace(/\r\n?/g, '\n').split('\n')
  const out: ReactNode[] = []
  let words: string[] = []
  const flush = (): void => {
    if (words.length) out.push(<p>{inline(words.join('\n'))}</p>)
    words = []
  }
  let i = 0
  while (i < lines.length) {
    const line = lines[i]
    const fence = FENCE.exec(line)
    if (fence) {
      flush()
      let end = i + 1
      while (end < lines.length && !/^\s{0,3}```\s*$/.test(lines[end])) end++
      const code = lines.slice(i + 1, end).join('\n')
      out.push(
        <div className="answer-code">
          <div className="flex items-center justify-between gap-2">
            <span className="text-xs text-muted">{fence[1]}</span>
            <CopyButton text={code} label="copyCode" />
          </div>
          <pre tabIndex={0}>
            <code>{code}</code>
          </pre>
        </div>
      )
      i = end + 1
      continue
    }
    const heading = HEADING.exec(line)
    if (heading) {
      flush()
      const Tag = (['h3', 'h3', 'h4'] as const)[heading[1].length - 1] ?? 'h5'
      out.push(<Tag>{inline(heading[2])}</Tag>)
      i++
      continue
    }
    if (RULE.test(line)) {
      flush()
      out.push(<hr />)
      i++
      continue
    }
    if (depth < 2 && QUOTE.test(line)) {
      flush()
      const quoted: string[] = []
      for (let row; i < lines.length && (row = QUOTE.exec(lines[i])); i++) quoted.push(row[1])
      out.push(
        <blockquote>
          <Blocks text={quoted.join('\n')} depth={depth + 1} />
        </blockquote>
      )
      continue
    }
    if (line.includes('|') && DIVIDER.test(lines[i + 1] ?? '') && lines[i + 1].includes('|')) {
      flush()
      const head = cells(line)
      // A heading written with a leading "|" has rows written the same way; a later line
      // without one is a paragraph again, even when it holds a "|" of its own.
      const edged = line.trimStart().startsWith('|')
      const rows: string[][] = []
      for (
        i += 2;
        i < lines.length &&
        lines[i].includes('|') &&
        (!edged || lines[i].trimStart().startsWith('|'));
        i++
      )
        rows.push(cells(lines[i]))
      // A row wider than its heading keeps every cell: the table grows to fit it.
      const width = Math.max(head.length, ...rows.map((row) => row.length))
      const columns = Array.from({ length: width }, (_, n) => n)
      out.push(
        <div className="answer-table" tabIndex={0} role="group">
          <table>
            <thead>
              <tr>
                {columns.map((n) => (
                  <th key={n} scope="col">
                    {inline(head[n] ?? '')}
                  </th>
                ))}
              </tr>
            </thead>
            <tbody>
              {rows.map((row, r) => (
                <tr key={r}>
                  {columns.map((n) => (
                    <td key={n}>{inline(row[n] ?? '')}</td>
                  ))}
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )
      continue
    }
    if (ITEM.test(line)) {
      flush()
      const items: Item[] = []
      while (i < lines.length) {
        const found = ITEM.exec(lines[i])
        if (found)
          items.push({
            indent: found[1].length,
            start: found[2] === undefined ? null : Number(found[2]),
            text: found[3]
          })
        else if (/^\s{2,}\S/.test(lines[i])) items[items.length - 1].text += `\n${lines[i].trim()}`
        else if (!lines[i].trim() && ITEM.test(lines[i + 1] ?? '')) {
          // An empty line between two points of one list.
        } else break
        i++
      }
      out.push(<Lists items={items} />)
      continue
    }
    if (line.trim()) words.push(line)
    else flush()
    i++
  }
  flush()
  return out
}

function Blocks({ text, depth }: { text: string; depth: number }): React.JSX.Element {
  return (
    <>
      {blocks(text, depth).map((block, i) => (
        <Fragment key={i}>{block}</Fragment>
      ))}
    </>
  )
}

export function AnswerText({ text }: { text: string }): React.JSX.Element {
  return (
    <div className="answer">
      <Blocks text={text} depth={0} />
    </div>
  )
}
