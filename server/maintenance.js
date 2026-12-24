import { connect } from './db.js'
import { locations, lockStore } from './storage.js'
import { activeDirectory, loadRelease } from './releases.js'
import { existsSync } from 'node:fs'
process.umask(0o077)
const { storage } = await loadRelease(activeDirectory())
const { initialize, verify, verifyFile, migrate, restore, snapshot } = storage
const [action, source, confirm] = process.argv.slice(2)
const paths = locations()
async function run() {
  if (action === 'verify') {
    console.log('校验通过，数据库版本', verifyFile(source || paths.file))
    return
  }
  const lock = lockStore(paths)
  try {
    const password = process.env.ADMIN_PASSWORD
    if (action === 'init') await initialize(paths, password)
    else if (action === 'restore') {
      if (confirm !== '--confirm')
        throw Error('恢复会替换当前数据。请先核对路径，再用 npm run restore -- 文件路径 --confirm')
      await restore(paths, source, password)
    } else if (['backup', 'upgrade'].includes(action)) {
      if (!existsSync(paths.file)) throw Error('未找到 stock.sqlite，请确认 DATA_DIR 指向原数据目录')
      const db = connect(paths.file)
      try {
        const from = verify(db)
        const file = snapshot(db, paths.backups, action === 'backup' ? 'manual' : 'upgrade')
        console.log('已保存并校验快照', file)
        if (action === 'upgrade') {
          await migrate(db, password)
          console.log('数据库版本', from, '→', verify(db))
        }
      } finally {
        db.close()
      }
    } else throw Error('未知维护命令')
    console.log('操作成功', paths.file)
  } finally {
    lock.close()
  }
}
run().catch((e) => {
  console.error(e.message)
  process.exitCode = 1
})
