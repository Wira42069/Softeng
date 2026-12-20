// Mirrors backend/src/lib/shared/*.ts into frontend/src/lib/shared/.
//   node scripts/sync-shared.mjs          copy (run after editing the backend copy)
//   node scripts/sync-shared.mjs --check  exit 1 if the frontend copy has drifted
import { mkdirSync, readdirSync, readFileSync, writeFileSync, existsSync } from 'node:fs'
import { dirname, join } from 'node:path'
import { fileURLToPath } from 'node:url'

const root = join(dirname(fileURLToPath(import.meta.url)), '..')
const from = join(root, 'backend', 'src', 'lib', 'shared')
const to = join(root, 'frontend', 'src', 'lib', 'shared')
const BANNER = '// GENERATED COPY of backend/src/lib/shared. Do not edit here: edit the backend file, then run `node scripts/sync-shared.mjs`.\n'

const check = process.argv.includes('--check')
const files = readdirSync(from).filter((f) => f.endsWith('.ts'))
let drift = 0
if (!check) mkdirSync(to, { recursive: true })
for (const file of files) {
  const wanted = BANNER + readFileSync(join(from, file), 'utf8')
  const target = join(to, file)
  const current = existsSync(target) ? readFileSync(target, 'utf8') : null
  if (current === wanted) continue
  if (check) {
    drift++
    console.error(`out of sync: frontend/src/lib/shared/${file}`)
  } else {
    writeFileSync(target, wanted)
    console.log(`synced ${file}`)
  }
}
if (check) {
  console.log(drift ? `${drift} file(s) out of sync. Run: node scripts/sync-shared.mjs` : 'shared files are in sync')
  process.exit(drift ? 1 : 0)
}
