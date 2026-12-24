import { fileURLToPath } from 'node:url'
import assert from 'node:assert/strict'
import { execFileSync, spawnSync } from 'node:child_process'
import { randomBytes } from 'node:crypto'
import { closeSync, mkdtempSync, mkdirSync, openSync, readFileSync, readdirSync, writeFileSync, appendFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join, resolve } from 'node:path'
import { setTimeout as delay } from 'node:timers/promises'

process.chdir(fileURLToPath(new URL('../../', import.meta.url)))
const dir = '.scratch/production-characters-and-looks'
const read = file => readFileSync(join(dir, file), 'utf8')
const scripts = [
  'productionProfiles', 'characterPortraits', 'defaultActor', 'characterLooks', 'createCast',
  'importDefaultActor', 'characterReferences', 'lookManagement', 'lookUploads', 'lookDefaults',
  'lookRemoval', 'lookProfile', 'chooseProfile', 'lookActor', 'lookReferences',
  'recastReview', 'lookBorrow', 'deriveLook', 'crossDeriveLook', 'lookReturn',
  'characterPreview', 'lookGenerate', 'lookBatch', 'lookAngles', 'lookEdit',
  'lookLate', 'publishProfile', 'publishAfterSelection', 'independentActor', 'publishRecovery',
  'lookConflict', 'actorRoleRemoval', 'lookBorrow', 'lookConcurrentDefaults', 'characterReplay',
  'lookOwnership', 'lookDeletionRace', 'castingJourney', 'productionJourney', 'characterLayouts',
]
const cases = [...new Set(scripts)]
const path = name => 'front/tests/' + name + '.mysql.mjs'
for (const name of cases) readFileSync(path(name))
const issues = readdirSync(dir + '/issues').filter(f => /^\d\d-.*\.md$/.test(f)).sort()
assert.equal(issues.length, 41)
const stories = [...read('spec.md').split('## Implementation Decisions')[0].matchAll(/^(\d+)\. (.+)$/gm)]
assert.equal(stories.length, 85)
const rows = ['编号\t票据\t候选脚本\t要求\t人工复核']
const tickets = issues.map((file, i) => {
  const id = file.slice(0, 2)
  assert.equal(Number(id), i + 1)
  const issue = read('issues/' + file).split('## Comments')[0]
  const script = scripts[i] || '综合交接'
  const links = issue.match(/S05a 用户故事 ([\d、]+)/)[1].split('、')
  for (const [j, [, text]] of [...issue.matchAll(/^- \[[ x]\] (.+)$/gm)].entries()) {
    rows.push([id + '.' + (j + 1), id, script, text, '缺证'].join('\t'))
  }
  return { id, links, script }
})
assert.equal(rows.length, 166)
for (const [i, [, number, text]] of stories.entries()) {
  assert.equal(Number(number), i + 1)
  const linked = tickets.filter(t => t.links.includes(number))
  assert.ok(linked.length, number)
  rows.push(['US' + number, linked.map(t => t.id), linked.map(t => t.script), text, '缺证'].join('\t'))
}
const matrix = rows.join('\n') + '\n'
const requested = process.argv.slice(2)
if (requested.length === 1 && requested[0] === '--matrix') {
  process.stdout.write(matrix)
  process.exit(0)
}
for (const name of requested) assert.ok(cases.includes(name), name)
const selected = requested.length ? requested : cases
const output = mkdtempSync(join(tmpdir(), 's05a41-'))
console.log(output)
writeFileSync(join(output, 'matrix.tsv'), matrix)
const git = (...args) => execFileSync('git', args, { encoding: 'utf8' }).trim()
const revision = git('rev-parse', 'HEAD')
const status = git('status', '--short')
writeFileSync(join(output, 'version.txt'), [revision, process.version, status, ...selected].join('\n'))
const docker = (...args) => execFileSync('docker', args, { encoding: 'utf8' }).trim()
const secret = randomBytes(16).toString('hex')
const container = docker('run', '-d', '--rm', '--name', 's05a41', '-e', 'MYSQL_ROOT_PASSWORD=' + secret,
  '-p', '127.0.0.1:33141:3306', 'mysql:8.0.39')
try {
  const mysql = ['exec', '-e', 'MYSQL_PWD=' + secret, container, 'mysql', '-h127.0.0.1', '-uroot', '-e']
  for (let i = 0; ; i++) {
    if (spawnSync('docker', [...mysql, 'SELECT 1'], { stdio: 'ignore' }).status === 0) break
    assert.ok(i < 90, 'MySQL startup timeout')
    await delay(1000)
  }
  for (const name of selected) {
    assert.equal(git('rev-parse', 'HEAD'), revision)
    const folder = join(output, name)
    mkdirSync(folder)
    const db = 'jellyfish_check_s05a41_' + randomBytes(6).toString('hex')
    docker(...mysql, 'CREATE DATABASE ' + db)
    const log = openSync(join(folder, 'test.log'), 'wx')
    const start = Date.now()
    const result = spawnSync(process.execPath, [path(name)], {
      stdio: ['ignore', log, log],
      env: { ...process.env, TMPDIR: folder, JELLYFISH_BROWSER_OUTPUT: folder, S05A_SUITE: '1',
        CANVAS_TEST_PYTHON: resolve('backend/.venv/bin/python'), CANVAS_BROWSER_MYSQL_STARTUP_MS: '120000',
        CANVAS_BROWSER_DATABASE_URL: 'mysql+aiomysql://root:' + secret + '@127.0.0.1:33141/' + db },
    })
    closeSync(log)
    const line = [name, db, result.status === 0 ? 'PASS' : 'FAIL', result.status ?? result.signal, Date.now() - start].join('\t')
    appendFileSync(join(output, 'results.tsv'), line + '\n')
    console.log(line)
    if (result.status !== 0) process.exitCode = 1
  }
} finally {
  docker('stop', container)
}
