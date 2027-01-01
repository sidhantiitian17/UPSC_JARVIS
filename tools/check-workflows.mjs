// Verifies the rules in specs/ci.feature against every workflow file. Run: node tools/check-workflows.mjs
import { readdirSync, readFileSync } from 'node:fs'
import { join } from 'node:path'

const dir = join(import.meta.dirname, '..', '.github', 'workflows')
const failures = []
const files = readdirSync(dir).filter((f) => /\.ya?ml$/.test(f))
if (files.length === 0) failures.push('no workflow files found')

for (const f of files) {
  const text = readFileSync(join(dir, f), 'utf8')
  const lines = text.split('\n')
  lines.forEach((line, i) => {
    const m = line.match(/^\s*-?\s*uses:\s*(\S+)/)
    if (m && !m[1].startsWith('./') && !/@[0-9a-f]{40}$/.test(m[1]))
      failures.push(`${f}:${i + 1} action not pinned to a 40-char SHA: ${m[1]}`)
  })
  if (/pull_request_target/.test(text)) failures.push(`${f}: pull_request_target is not allowed`)
  if (!/^permissions:\s*\n\s+contents:\s*read\s*$/m.test(text))
    failures.push(`${f}: top-level permissions must be exactly contents: read`)
  const checkouts = lines.filter((l) => /uses:\s*actions\/checkout@/.test(l)).length
  const noPersist = (text.match(/persist-credentials:\s*false/g) ?? []).length
  if (checkouts !== noPersist) failures.push(`${f}: every checkout needs persist-credentials: false`)
}

const ci = readFileSync(join(dir, 'ci.yml'), 'utf8')
for (const smoke of ['navigation-smoke', 'external-mock-import-smoke', 'mods-smoke']) {
  if (!ci.includes(`e2e/${smoke}.mjs`)) failures.push(`ci.yml: ${smoke} is not run`)
}
// Windows SignPath signing (specs/ci.feature): manual dispatch only, fail-closed
// without the SignPath secret/variables, unsigned artifact goes to SignPath and
// the signed artifact is kept as a workflow artifact. Never a GitHub release,
// and the generic packaging hold stays in place.
if (!files.includes('windows-signpath.yml')) {
  failures.push('windows-signpath.yml: signing workflow is missing')
} else {
  const sign = readFileSync(join(dir, 'windows-signpath.yml'), 'utf8')
  if (!/^on:\s*\n\s+workflow_dispatch:\s*$/m.test(sign))
    failures.push('windows-signpath.yml: must trigger only on workflow_dispatch')
  if (/^\s+(push|pull_request|schedule):/m.test(sign))
    failures.push('windows-signpath.yml: push/pull_request/schedule triggers are not allowed')
  for (const needle of [
    'secrets.SIGNPATH_API_TOKEN',
    'vars.SIGNPATH_ORGANIZATION_ID',
    'vars.SIGNPATH_PROJECT_SLUG',
    'vars.SIGNPATH_SIGNING_POLICY_SLUG',
    'signpath/github-action-submit-signing-request@',
    'electron-builder.signpath.yml',
    '--publish never',
    'environment: windows-signing'
  ]) {
    if (!sign.includes(needle)) failures.push(`windows-signpath.yml: missing ${needle}`)
  }
  if (/gh release|action-gh-release|create-release|softprops/.test(sign))
    failures.push('windows-signpath.yml: publishing a GitHub release is not allowed')
}
const builder = readFileSync(
  join(import.meta.dirname, '..', 'apps', 'desktop', 'electron-builder.yml'),
  'utf8'
)
if (!/^publish: null$/m.test(builder) || !builder.includes('build/refuse-unverified-package.cjs'))
  failures.push('electron-builder.yml: publish must stay null behind the packaging hold')

const verify = readFileSync(join(import.meta.dirname, '..', 'scripts', 'verify.mjs'), 'utf8')
if (!verify.includes('.node-test.mjs'))
  failures.push('scripts/verify.mjs: node:test files (*.node-test.mjs) are not run')

if (failures.length) {
  console.error(failures.join('\n'))
  process.exit(1)
}
console.log(`ok: ${files.length} workflow file(s) satisfy specs/ci.feature`)
