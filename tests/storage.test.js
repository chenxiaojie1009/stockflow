import { test } from 'node:test'
import assert from 'node:assert/strict'
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { join, resolve } from 'node:path'
import { spawn, spawnSync } from 'node:child_process'
import { once } from 'node:events'
import { DatabaseSync } from 'node:sqlite'
import {
  existing,
  initialize,
  lockStore,
  daily,
  verifyFile,
  listBackups,
  restore,
  verify,
} from '../server/storage.js'
const password = 'test-storage-123'
function paths(t) {
  const dir = mkdtempSync(join(process.cwd(), '.test-store-'))
  t.after(() => rmSync(dir, { recursive: true, force: true }))
  return { dir, file: join(dir, 'stock.sqlite'), backups: join(dir, 'backups') }
}
function cli(p, action, ...args) {
  return spawnSync(process.execPath, ['server/maintenance.js', action, ...args], {
    encoding: 'utf8',
    env: { ...process.env, DATA_DIR: p.dir, BACKUP_DIR: p.backups, ADMIN_PASSWORD: password },
  })
}
test('数据缺失不新建空库，重复初始化、并发维护和未知版本被拒绝', async (t) => {
  const p = paths(t)
  assert.throws(() => existing(p.file), /DATA_DIR/)
  await initialize(p, password)
  await assert.rejects(initialize(p, password), /禁止/)
  const lock = lockStore(p)
  const attempt = cli(p, 'upgrade')
  lock.close()
  assert.notEqual(attempt.status, 0)
  assert.match(attempt.stderr, /正在使用/)
  const db = existing(p.file)
  db.exec('PRAGMA user_version=999')
  db.close()
  assert.notEqual(cli(p, 'upgrade').status, 0)
})
test('从 v1 迁移前备份，旧单据、人员、历史不丢失，旧会话失效，重复升级安全', async (t) => {
  const p = paths(t)
  const v1 = new DatabaseSync(p.file)
  v1.exec(readFileSync(new URL('../server/schema-v1.sql', import.meta.url), 'utf8'))
  v1.exec(`INSERT INTO people VALUES(7,'张三','仓库','13800000000','2025-01-01',0);
 INSERT INTO sessions VALUES ('old',7,9999999999999);
 INSERT INTO records VALUES(9,'CG001',7,'张三','仓库','13800000000','purchase','[{"name":"A4纸"}]','办公',NULL,NULL,'2025-01-01','processing','abc');
 INSERT INTO events VALUES(11,9,'processing','已询价','2025-01-01');`)
  v1.close()
  const result = cli(p, 'upgrade')
  assert.equal(result.status, 0, result.stderr)
  const backup = join(p.backups, listBackups(p.backups)[0].name)
  assert.equal(verifyFile(backup), 1)
  assert.equal(cli(p, 'upgrade').status, 0)
  let db = existing(p.file)
  assert.equal(db.prepare('SELECT enabled FROM people WHERE id=7').get().enabled, 0)
  assert.equal(db.prepare('SELECT COUNT(*) n FROM sessions').get().n, 0)
  assert.equal(db.prepare('SELECT status FROM records WHERE id=9').get().status, 'pending')
  assert.equal(db.prepare('SELECT note FROM events WHERE id=11').get().note, '已询价')
  assert.equal(db.prepare('SELECT count(*) n FROM events').get().n, 2)
  db.close()
  await restore(p, backup, password)
  db = existing(p.file)
  assert.equal(db.prepare('SELECT number FROM records WHERE id=9').get().number, 'CG001')
  db.close()
})
test('备份恢复、恢复前快照、损坏文件拒绝、每天不重复备份', async (t) => {
  const p = paths(t)
  await initialize(p, password)
  let db = existing(p.file)
  const file = daily(db, p.backups)
  assert.equal(daily(db, p.backups), undefined)
  db.exec("UPDATE people SET name='新姓名'")
  db.close()
  const bad = join(p.dir, 'invalid.sqlite')
  writeFileSync(bad, 'invalid')
  await assert.rejects(restore(p, bad, password))
  assert.equal(verifyFile(p.file), 2)
  assert.notEqual(cli(p, 'restore', file).status, 0)
  assert.equal(cli(p, 'restore', file, '--confirm').status, 0)
  db = existing(p.file)
  assert.equal(db.prepare('SELECT name FROM people').get().name, '总管理员')
  db.close()
  const rollback = listBackups(p.backups).find((b) => b.name.includes('restore'))
  await restore(p, join(p.backups, rollback.name), password)
  db = existing(p.file)
  assert.equal(db.prepare('SELECT name FROM people').get().name, '新姓名')
  db.close()
})
test('进程被强制终止后，WAL 恢复已提交单据，回滚半笔审批', { timeout: 15000 }, async (t) => {
  const p = paths(t)
  await initialize(p, password)
  const child = spawn(process.execPath, [
    '--input-type=module',
    '-e',
    `
   import {connect,addRecord,addEvent,atomic} from './server/db.js'
   const db=connect(process.argv[1])
   const actor=db.prepare('SELECT * FROM people').get()
   const application={kind:'purchase',phases:['一期','三期'],requestKey:'test',items:[{name:'电脑',qty:1,unit:'台'}],purpose:'办公'}
   const id=atomic(db,()=>addRecord(db,actor,application))
   db.exec('BEGIN IMMEDIATE')
   addEvent(db,id,'approved','故障中断',actor)
   process.stdout.write('ready')
   setInterval(()=>{},10000)
 `,
    resolve(p.file),
  ])
  t.after(() => {
    if (child.exitCode === null && !child.killed) child.kill('SIGKILL')
  })
  const [ready] = await once(child.stdout, 'data')
  assert.equal(ready.toString(), 'ready')
  const exited = once(child, 'exit')
  child.kill('SIGKILL')
  await exited
  const db = existing(p.file)
  assert.equal(verify(db), 2)
  const row = db.prepare('SELECT * FROM records').get()
  assert.deepEqual(JSON.parse(row.phases), ['一期', '三期'])
  assert.equal(row.status, 'pending')
  assert.equal(db.prepare('SELECT count(*) n FROM events').get().n, 1)
  db.close()
})
