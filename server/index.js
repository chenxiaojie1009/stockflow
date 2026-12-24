import { existsSync } from 'node:fs'
import { createServer } from 'node:http'
import { join, relative } from 'node:path'
import { locations, lockStore, safeDirectory, saveConfig } from './storage.js'
import { activeDirectory, loadRelease, stageRelease } from './releases.js'
import { bad } from './accounts.js'
import { seed, demoPassword } from './demo.js'

process.umask(0o077)
const env = process.env
const demo = process.argv.includes('--demo')
const port = Number(env.PORT || 3000)
const host = demo ? '127.0.0.1' : env.HOST || '127.0.0.1'
let release = await loadRelease(activeDirectory())
let paths = locations(demo)
let lock = lockStore(paths)
if (demo && !existsSync(paths.file)) await release.storage.initialize(paths, demoPassword)
let db = release.storage.existing(paths.file, true)
if (demo) {
  if (release.storage.verify(db) !== release.storage.version) {
    release.storage.snapshot(db, paths.backups, 'upgrade')
    await release.storage.migrate(db)
  }
  await seed(db)
}
const health = { error: '' }
let busy = false
let requests = 0
function maintain() {
  if (busy) return
  try {
    db.prepare('DELETE FROM sessions WHERE expires<=?').run(Date.now())
    release.storage.daily(db, paths.backups)
    health.error = ''
  } catch (error) {
    console.error('自动备份失败', error)
    health.error = '自动备份失败，请检查磁盘容量、备份目录权限和服务日志。'
  }
}

function changePaths(input) {
  const dir = safeDirectory(input.dir)
  const backups = safeDirectory(input.backups)
  if (!relative(dir, backups)) throw bad(400, '数据目录和备份目录不能相同')
  const move = !!relative(paths.dir, dir)
  if (!move && !relative(paths.backups, backups)) throw bad(400, '目录没有变化')
  const next = { dir, backups, file: join(dir, 'stock.sqlite'), config: paths.config }
  const nextLock = move ? lockStore(next) : lock
  let nextDb
  try {
    // Confirm backup write and verification before switching any paths.
    release.storage.snapshot(db, backups)
    nextDb = move ? release.storage.copyLive(db, next) : db
    const app = build(release, nextDb, next)
    saveConfig(next.config, { dir, backups })
    const old = { db, lock }
    paths = next
    lock = nextLock
    db = nextDb
    handler = app
    health.error = ''
    if (move) {
      old.db.close()
      old.lock.close()
    }
  } catch (err) {
    if (move && lock !== nextLock) {
      nextDb?.close()
      nextLock.close()
    }
    throw err
  }
}

async function upgrade(bytes) {
  const staged = await stageRelease(bytes, release)
  release.storage.snapshot(db, paths.backups, 'upgrade')
  const app = build(staged.release, db, paths)
  staged.activate()
  release = staged.release
  handler = app
  return release.pkg.version
}
async function exclusive(action) {
  if (busy || requests > 1) throw bad(409, '还有其他请求正在处理，请稍后重试')
  busy = true
  try {
    return await action()
  } catch (err) {
    if (err.status) throw err
    console.error('维护失败', err)
    if (['EACCES', 'EPERM', 'EROFS'].includes(err.code))
      throw bad(400, '服务账号没有目录读写权限。Windows 安装版请为 LOCAL SERVICE 选择可写目录。')
    if (err.code === 'ENOSPC') throw bad(400, '磁盘空间不足，请清理空间或更换目录')
    throw bad(400, '操作失败，请检查目录权限、文件格式、可用空间和服务日志')
  } finally {
    busy = false
  }
}

function build(code, database, dirs) {
  return code.createApp({
    db: database, demo, backups: dirs.backups, health,
    maintenance: { dir: dirs.dir, exclusive, changePaths, upgrade },
    secure: !demo && (env.SECURE_COOKIE === '1' || env.PUBLIC_URL?.startsWith('https://')),
    trustedProxy: !demo && env.TRUST_PROXY === '1',
  })
}
let handler = build(release, db, paths)
maintain()
const timer = setInterval(maintain, 3600000)
timer.unref()
const server = createServer((req, res) => {
  if (busy) {
    res.writeHead(503, { 'Content-Type': 'application/json; charset=utf-8', 'Retry-After': '5' })
    res.end(JSON.stringify({ message: '系统维护中，请稍后重试' }))
    return
  }
  requests++
  res.once('close', () => { requests-- })
  handler(req, res)
})
server.listen(port, host, () =>
  console.log('物资通 v' + release.pkg.version + (demo ? '（本机演示）' : '') + ' http://' + host + ':' + server.address().port),
)
let stopping = false
function shutdown() {
  if (stopping) return
  stopping = true
  clearInterval(timer)
  server.close(() => {
    db.close()
    lock.close()
  })
}
for (const signal of ['SIGINT', 'SIGTERM']) process.once(signal, shutdown)
if (env.STOCKFLOW_SERVICE === '1') {
  process.stdin.once('end', shutdown)
  process.stdin.once('error', shutdown)
  process.stdin.resume()
}
