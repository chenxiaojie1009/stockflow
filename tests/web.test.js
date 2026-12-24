import { test } from 'node:test'
import assert from 'node:assert/strict'
import { spawn, spawnSync } from 'node:child_process'
import { once } from 'node:events'
import { cpSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import { initialize, existing, verifyFile, listBackups } from '../server/storage.js'

test('网页升级、切换目录、备份上传恢复、签名版本切换与重启持久化', { timeout: 30000 }, async (t) => {
  const cwd = mkdtempSync(join(process.cwd(), '.test-store-'))
  let child, origin, cookie = ''
  async function stop() {
    if (!child || child.exitCode !== null) return
    const closed = once(child, 'exit')
    child.stdin.end()
    assert.equal((await closed)[0], 0)
  }
  t.after(async () => {
    await stop()
    rmSync(cwd, { recursive: true, force: true })
  })
  const dir = join(cwd, 'original'), backups = join(cwd, 'backups')
  const file = join(dir, 'stock.sqlite')
  const env = { ...process.env, STOCKFLOW_SERVICE: '1', HOST: '127.0.0.1', PORT: '0',
    DATA_DIR: dir, BACKUP_DIR: backups, STOCKFLOW_SIGNING_KEY: join(cwd, '.key') }
  await initialize({ dir, file }, '123456')
  const old = existing(file)
  old.exec('DROP TABLE photos; PRAGMA user_version=2')
  for (const column of ['useLocation', 'hasTicket', 'ticketNo', 'returned', 'handler'])
    old.exec('ALTER TABLE records DROP COLUMN ' + column)
  old.close()
  cpSync('server', join(cwd, 'server'), { recursive: true })
  mkdirSync(join(cwd, 'dist'))
  writeFileSync(join(cwd, 'dist/index.html'), 'new app')
  const pkg = JSON.parse(readFileSync('package.json'))
  writeFileSync(join(cwd, 'package.json'), JSON.stringify({ ...pkg, version: '9.9.9' }))
  const pack = spawnSync(process.execPath, ['server/pack.js'], { cwd, env, encoding: 'utf8' })
  assert.equal(pack.status, 0, pack.stderr)
  writeFileSync(join(cwd, 'package.json'), JSON.stringify(pkg))
  writeFileSync(join(cwd, 'dist/index.html'), 'old app')
  async function start() {
    child = spawn(process.execPath, ['server/index.js'], { cwd, env, stdio: ['pipe','pipe','inherit'] })
    const ready = await Promise.race([once(child.stdout, 'data'), once(child, 'exit')])
    origin = String(ready[0]).match(/http:\/\/127.0.0.1:\d+/)?.[0]
    assert(origin, 'server startup failed')
  }
  async function send(path, body, expected = 200) {
    const raw = Buffer.isBuffer(body)
    const response = await fetch(origin + '/api/' + path, {
      method: body ? 'POST' : 'GET',
      headers: { cookie, 'x-wzt': '1', 'x-confirm': '1',
        'content-type': raw ? 'application/octet-stream' : 'application/json' },
      body: raw ? body : JSON.stringify(body),
    })
    if (response.headers.has('set-cookie')) cookie = response.headers.get('set-cookie').split(';')[0]
    const text = await response.text()
    assert.equal(response.status, expected, path + ' ' + text)
    return JSON.parse(text)
  }
  const login = () => send('login', { username: 'admin', password: '123456' })
  await start()
  await login()
  assert.equal((await send('session')).needsUpgrade, true)
  await send('records', undefined, 409)
  await send('admin/upgrade', { confirm: true })
  assert.equal((await send('session')).needsUpgrade, false)
  assert.equal(verifyFile(file), 3)
  const before = listBackups(backups).find(b => b.name.includes('upgrade'))
  assert.equal(verifyFile(join(backups, before.name)), 2)
  await send('admin/upgrade', { confirm: true }, 409)
  const next = { dir: join(cwd, '新库'), backups: join(cwd, '新备份'), confirm: true }
  await send('admin/directories', { ...next, dir: 'relative' }, 400)
  await send('admin/directories', { ...next, dir: join(cwd, 'dist') }, 400)
  await send('admin/directories', next)
  assert.equal(verifyFile(join(next.dir, 'stock.sqlite')), 3)
  await send('admin/directories', { ...next, dir }, 409)
  await send('admin/restore-file', Buffer.from('not a backup'), 400)
  assert.equal((await send('session')).user.username, 'admin')
  await send('admin/restore-file', readFileSync(join(backups, before.name)))
  assert.equal((await send('session')).user, null)
  await login()
  const update = readFileSync(join(cwd, 'StockFlow-9.9.9.wzt'))
  const invalid = Buffer.from(update)
  invalid[0] ^= 1
  await send('admin/upgrade-file', invalid, 400)
  assert.equal((await send('admin/upgrade-file', update)).result, '9.9.9')
  assert.equal(await (await fetch(origin)).text(), 'new app')
  await send('admin/upgrade-file', update, 409)
  await stop()
  await start()
  const info = await send('admin/system')
  assert.equal(info.version, '9.9.9')
  assert.equal(info.dir, next.dir)
  assert.equal(info.backupDir, next.backups)
  assert(info.backups.some(b => b.name.includes('restore')))
  assert(info.backups.some(b => b.name.includes('upgrade')))
  assert.equal((await send('session')).user.username, 'admin')
})
