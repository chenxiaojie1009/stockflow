import { existsSync } from 'node:fs'
import { locations, lockStore, initialize, existing, daily } from './storage.js'
import { createApp } from './app.js'
import { seed, demoPassword } from './demo.js'

process.umask(0o077)
const env = process.env
const demo = process.argv.includes('--demo')
const port = Number(env.PORT || 3000)
const host = demo ? '127.0.0.1' : env.HOST || '127.0.0.1'
const paths = locations(demo)
const lock = lockStore(paths)
if (demo && !existsSync(paths.file)) await initialize(paths, demoPassword)
const db = existing(paths.file)
if (demo) await seed(db)
const health = { error: '' }
function maintain() {
  try {
    db.prepare('DELETE FROM sessions WHERE expires<=?').run(Date.now())
    daily(db, paths.backups)
    health.error = ''
  } catch (error) {
    console.error('自动备份失败', error)
    health.error = '自动备份失败，请检查磁盘容量、备份目录权限和服务日志。'
  }
}
maintain()
const timer = setInterval(maintain, 3600000)
timer.unref()
const app = createApp({
  db,
  demo,
  backups: paths.backups,
  health,
  secure: !demo && (env.SECURE_COOKIE === '1' || env.PUBLIC_URL?.startsWith('https://')),
  trustedProxy: !demo && env.TRUST_PROXY === '1',
})
const server = app.listen(port, host, () =>
  console.log('物资通 v2' + (demo ? '（本机演示）' : '') + ' http://' + host + ':' + port),
)
for (const signal of ['SIGINT', 'SIGTERM'])
  process.once(signal, () =>
    server.close(() => {
      clearInterval(timer)
      db.close()
      lock.close()
    }),
  )
