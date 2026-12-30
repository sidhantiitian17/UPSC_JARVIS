// Import NCERT page/paragraph/line tags (JSONL) into the bundled PYQ Lab data.
//
// Usage:
//   node scripts/import-ncert-page-tags.mjs <tags.jsonl> [more.jsonl ...]
//   node scripts/import-ncert-page-tags.mjs --out <path> <tags.jsonl> [...]
//   node scripts/import-ncert-page-tags.mjs --replace --remove-ids <ids.txt> \
//     --supersedes <old-file.jsonl> <tags.jsonl> [...]
//
// --replace lets a corrected row overwrite a different existing tag for
// the same question (without it, conflicts are refused). --remove-ids
// takes a file of question ids (one per line) or a comma-separated list
// and drops those tags, e.g. multi-question chunk parents replaced by
// split sub-questions whose ids carry a dot suffix (…SEQ03.a).
// --supersedes drops a stale entry from the bundle's source list.
//
// Each JSONL row uses the generic page-tag schema, whatever the paper
// (Prelims, Mains, CSAT, ...):
//   question_id, subject, status ("tagged" | "no_ncert_source"), ncert_code,
//   class, book_title, chapter_file, pdf_page, paragraph_index_on_page,
//   line_start, line_end, anchor_short, match_reason, owner_verified
// Rows merge into the existing bundled file by question_id, so a later
// Mains/CSAT file adds to the Prelims tags instead of replacing them.
// A row that conflicts with an existing tag for the same question, a
// malformed row, or a "tagged" row without a full page reference is
// refused: nothing is written unless every input row validates.
// owner_verified is carried through exactly as supplied; importing a
// machine draft never upgrades it.
import { readFileSync, writeFileSync, existsSync } from 'node:fs'
import path from 'node:path'
import { fileURLToPath } from 'node:url'

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..')
const DEFAULT_OUT = path.join(
  root,
  'apps/desktop/src/renderer/src/pyq/lab/ncert-page-tags.json'
)
const REF_FIELDS = [
  'ncert_code',
  'class',
  'book_title',
  'chapter_file',
  'pdf_page',
  'paragraph_index_on_page',
  'line_start',
  'line_end',
  'anchor_short'
]
const FIELDS = ['subject', 'status', ...REF_FIELDS, 'match_reason', 'owner_verified']

function fail(message) {
  console.error(`import-ncert-page-tags: ${message}`)
  process.exit(1)
}

function validate(row, where) {
  if (row === null || typeof row !== 'object' || Array.isArray(row))
    fail(`${where}: row is not an object`)
  const id = row.question_id
  if (typeof id !== 'string' || !/^[A-Za-z0-9][A-Za-z0-9-]*(\.[a-z])?$/.test(id))
    fail(`${where}: bad question_id ${JSON.stringify(id)}`)
  if (typeof row.subject !== 'string' || !row.subject.trim())
    fail(`${where} ${id}: subject is required`)
  if (row.status !== 'tagged' && row.status !== 'no_ncert_source')
    fail(`${where} ${id}: unknown status ${JSON.stringify(row.status)}`)
  if (typeof row.match_reason !== 'string' || !row.match_reason.trim())
    fail(`${where} ${id}: match_reason is required`)
  if (typeof row.owner_verified !== 'boolean')
    fail(`${where} ${id}: owner_verified must be a boolean`)
  if (row.status === 'tagged') {
    for (const field of REF_FIELDS)
      if (row[field] === null || row[field] === undefined || row[field] === '')
        fail(`${where} ${id}: tagged row is missing ${field}`)
    for (const field of ['class', 'pdf_page', 'paragraph_index_on_page', 'line_start', 'line_end'])
      if (!Number.isInteger(row[field]) || row[field] < 1)
        fail(`${where} ${id}: ${field} must be a positive integer`)
    if (row.line_end < row.line_start) fail(`${where} ${id}: line_end is before line_start`)
  } else {
    for (const field of REF_FIELDS)
      if (row[field] !== null && row[field] !== undefined)
        fail(`${where} ${id}: no_ncert_source row must leave ${field} null`)
  }
  const tag = {}
  for (const field of FIELDS) tag[field] = row[field] ?? null
  return [id, tag]
}

const args = process.argv.slice(2)
let out = DEFAULT_OUT
let replace = false
const removeIds = []
const supersedes = []
const inputs = []
for (let i = 0; i < args.length; i++) {
  if (args[i] === '--out') {
    if (!args[i + 1]) fail('--out needs a path')
    out = path.resolve(args[++i])
  } else if (args[i] === '--replace') replace = true
  else if (args[i] === '--remove-ids') {
    if (!args[i + 1]) fail('--remove-ids needs a file or comma-separated ids')
    const value = args[++i]
    if (existsSync(value))
      removeIds.push(...readFileSync(value, 'utf8').split(/\r?\n/).map((l) => l.trim()).filter(Boolean))
    else removeIds.push(...value.split(',').map((l) => l.trim()).filter(Boolean))
  } else if (args[i] === '--supersedes') {
    if (!args[i + 1]) fail('--supersedes needs a source file name')
    supersedes.push(path.basename(args[++i]))
  } else inputs.push(args[i])
}
if (!inputs.length) fail('give at least one .jsonl file to import')

const bundle = existsSync(out)
  ? JSON.parse(readFileSync(out, 'utf8'))
  : { schema_version: 1, sources: [], tags: {} }
if (bundle.schema_version !== 1 || typeof bundle.tags !== 'object')
  fail(`${out}: unsupported bundled format`)

let added = 0
let unchanged = 0
let replaced = 0
let removed = 0
for (const id of removeIds) {
  if (bundle.tags[id]) {
    delete bundle.tags[id]
    removed++
  }
}
if (supersedes.length)
  bundle.sources = bundle.sources.filter((s) => !supersedes.includes(s.file))
for (const input of inputs) {
  const name = path.basename(input)
  const lines = readFileSync(input, 'utf8').split(/\r?\n/).filter((line) => line.trim())
  let tagged = 0
  for (const [index, line] of lines.entries()) {
    let row
    try {
      row = JSON.parse(line)
    } catch {
      fail(`${name}:${index + 1}: not valid JSON`)
    }
    const [id, tag] = validate(row, `${name}:${index + 1}`)
    if (tag.status === 'tagged') tagged++
    const existing = bundle.tags[id]
    if (existing && JSON.stringify(existing) !== JSON.stringify(tag) && !replace)
      fail(`${name}:${index + 1}: ${id} already has a different tag; refusing to replace it`)
    if (existing && JSON.stringify(existing) !== JSON.stringify(tag)) {
      bundle.tags[id] = tag
      replaced++
    } else if (existing) unchanged++
    else {
      bundle.tags[id] = tag
      added++
    }
  }
  const source = { file: name, rows: lines.length, tagged, no_ncert_source: lines.length - tagged }
  bundle.sources = [...bundle.sources.filter((s) => s.file !== name), source]
  console.log(`${name}: ${source.rows} rows (${tagged} tagged, ${source.no_ncert_source} no NCERT source)`)
}

bundle.tags = Object.fromEntries(Object.entries(bundle.tags).sort(([a], [b]) => a.localeCompare(b)))
writeFileSync(out, `${JSON.stringify(bundle, null, 1)}\n`)
const all = Object.values(bundle.tags)
console.log(
  `wrote ${path.relative(root, out)}: ${all.length} tags ` +
    `(${all.filter((t) => t.status === 'tagged').length} tagged, ` +
    `${all.filter((t) => t.status === 'no_ncert_source').length} no NCERT source, ` +
    `${all.filter((t) => t.owner_verified).length} owner-verified); ` +
    `${added} added, ${replaced} replaced, ${removed} removed, ${unchanged} unchanged`
)
