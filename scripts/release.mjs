// Build the Windows installer and publish it as a GitHub release the auto-updater can read.
// Usage: npm run release [-- --notes "What changed"]   (needs the gh CLI, logged in)
// Uploads FreeCue-Setup-<v>.exe, its .blockmap (for small, differential updates next time) and latest.yml.
import { execFileSync, spawnSync } from 'node:child_process'
import fs from 'node:fs'
import path from 'node:path'

const root = path.resolve(import.meta.dirname, '..')
const run = (cmd, args, opts = {}) => execFileSync(cmd, args, { cwd: root, encoding: 'utf8', ...opts })
const fail = (msg) => {
  console.error(`release: ${msg}`)
  process.exit(1)
}

const { version } = JSON.parse(fs.readFileSync(path.join(root, 'package.json'), 'utf8'))
const tag = `v${version}`

if (spawnSync('gh', ['auth', 'status'], { cwd: root, stdio: 'ignore', shell: process.platform === 'win32' }).status !== 0) fail('gh is not logged in: run gh auth login')
if (run('git', ['status', '--porcelain']).trim()) fail('the working tree has uncommitted changes')
const head = run('git', ['rev-parse', 'HEAD']).trim()
run('git', ['fetch', '--quiet', 'origin'])
if (!run('git', ['branch', '-r', '--contains', head]).trim()) fail('push this commit first: the release tag is created on GitHub at it')
if (spawnSync('gh', ['release', 'view', tag], { cwd: root, stdio: 'ignore', shell: process.platform === 'win32' }).status === 0) {
  fail(`release ${tag} already exists: bump the version in package.json first`)
}

const notesIdx = process.argv.indexOf('--notes')
const notes = notesIdx > 0 ? process.argv[notesIdx + 1] ?? '' : `FreeCue ${version}`

console.log(`release: building ${tag}…`)
const build = spawnSync('npm', ['run', 'dist'], { cwd: root, stdio: 'inherit', shell: process.platform === 'win32' })
if (build.status !== 0) fail('the build failed')

const dist = path.join(root, 'dist')
const exe = path.join(dist, `FreeCue-Setup-${version}.exe`)
const blockmap = `${exe}.blockmap`
const latest = path.join(dist, 'latest.yml')
for (const f of [exe, blockmap, latest]) if (!fs.existsSync(f)) fail(`missing ${path.relative(root, f)}`)
// dist/ keeps older builds: make sure latest.yml describes this one, or every client would be pointed at the wrong file
const yml = fs.readFileSync(latest, 'utf8')
if (!new RegExp(`^version:\\s*${version.replace(/\./g, '\\.')}\\s*$`, 'm').test(yml)) fail(`dist/latest.yml is not for ${version}`)
if (!yml.includes(`FreeCue-Setup-${version}.exe`)) fail(`dist/latest.yml does not name FreeCue-Setup-${version}.exe`)

console.log(`release: publishing ${tag}…`)
// not a draft or prerelease: the updater only sees the latest full release
run('gh', ['release', 'create', tag, exe, blockmap, latest, '--target', head, '--title', `FreeCue ${version}`, '--notes', notes], { stdio: 'inherit' })
console.log(`release: done. Installed copies of FreeCue will find ${version} on their next check.`)
