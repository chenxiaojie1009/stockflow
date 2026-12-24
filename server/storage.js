import { DatabaseSync } from 'node:sqlite'
import {
  closeSync,
  existsSync,
  fsyncSync,
  mkdirSync,
  openSync,
  realpathSync,
  readdirSync,
  readFileSync,
  renameSync,
  statSync,
  unlinkSync,
  writeFileSync,
} from 'node:fs'
import { dirname, isAbsolute, join, relative, resolve, sep } from 'node:path'
import { fileURLToPath } from 'node:url'
import { randomUUID } from 'node:crypto'
import { atomic, connect } from './db.js'
import { bad, insertUser, password, passwordHash } from './accounts.js'

export const version = 3
const appId = 1465537586
const schema = readFileSync(new URL('./schema-v1.sql', import.meta.url), 'utf8')
function canonical(path) {
  if (existsSync(path)) return realpathSync.native(path)
  const parent = dirname(path)
  if (parent === path) return path
  return join(canonical(parent), relative(parent, path))
}
export function safeDirectory(path) {
  if (!isAbsolute(path) || /^[\\/]{2}/.test(path) ||
      (process.platform === 'win32' && (!/^[a-z]:[\\/]/i.test(path) || /[:*?"<>|]|[. ](?:[\\/]|$)/.test(path.slice(2)))))
    throw bad(400, '请填写服务器本地磁盘上的绝对目录路径')
  const target = canonical(resolve(path))
  const root = fileURLToPath(new URL('../', import.meta.url))
  for (const folder of ['dist', 'public', 'updates', 'server', 'node_modules']) {
    const sub = relative(canonical(join(root, folder)), target)
    if (!isAbsolute(sub) && sub !== '..' && !sub.startsWith('..' + sep))
      throw bad(400, '数据与备份目录必须位于程序和静态资源目录之外')
  }
  return target
}
export function locations(demo = false) {
  const initial = safeDirectory(resolve(process.env.DATA_DIR || 'data'))
  const config = join(initial, '.stockflow-paths.json')
  const saved = !demo && existsSync(config) ? JSON.parse(readFileSync(config, 'utf8')) : null
  const dir = saved ? safeDirectory(saved.dir) : initial
  const file = join(dir, demo ? 'example-v2.sqlite' : 'stock.sqlite')
  const backups = demo ? join(dir, 'demo-backups')
    : safeDirectory(saved ? saved.backups : resolve(process.env.BACKUP_DIR || join(dir, 'backups')))
  return { dir, file, backups, config }
}

export function saveConfig(file, data) {
  const temp = file + '.' + randomUUID() + '.partial'
  writeFileSync(temp, JSON.stringify(data), { flag: 'wx', mode: 0o600 })
  publish(temp, file)
}

// The service and maintenance commands hold the same process lifetime lock.
// SQLite releases it even if the process is killed without running a cleanup handler.
export function lockStore({ file, dir }) {
  mkdirSync(dir, { recursive: true, mode: 0o700 })
  const lock = new DatabaseSync(file + '.lock')
  try {
    lock.exec('BEGIN EXCLUSIVE')
  } catch {
    lock.close()
    throw Error('数据库正在使用。请先停止物资通服务或等待维护任务结束。')
  }
  return lock
}

function versionOf(db) {
  const n = db.prepare('PRAGMA user_version').get().user_version
  const id = db.prepare('PRAGMA application_id').get().application_id
  if ((n === 2 || n === version) && id === appId) return n
  if (
    !n &&
    !id &&
    db
      .prepare(
        "SELECT count(*) AS n FROM sqlite_master WHERE type='table' AND name IN ('people','records','sessions','events')",
      )
      .get().n === 4
  ) {
    db.prepare('SELECT id,name,department,phone,demo FROM people LIMIT 0')
    db.prepare('SELECT id,person,items,requestKey FROM records LIMIT 0')
    return 1
  }
  throw Error('未知数据库或版本过新，已停止操作')
}
export function verify(db) {
  const v = versionOf(db)
  if (
    db.prepare('PRAGMA integrity_check').get().integrity_check !== 'ok' ||
    db.prepare('PRAGMA foreign_key_check').get()
  )
    throw Error('数据库完整性检查失败')
  if (v >= 2) {
    if (v >= 3) {
      db.prepare('SELECT useLocation,hasTicket,ticketNo,returned,handler FROM records LIMIT 0')
      db.prepare('SELECT record,photo FROM photos LIMIT 0')
    }
    db.prepare('SELECT phases,createdBy,sourceNo FROM records LIMIT 0')
    db.prepare('SELECT actor FROM events LIMIT 0')
    if (
      db
        .prepare(
          'SELECT 1 FROM records WHERE json_valid(items)=0 OR json_valid(phases)=0 OR json_array_length(items)<1 LIMIT 1',
        )
        .get()
    )
      throw Error('单据内容校验失败')
    if (
      db
        .prepare(
          'SELECT 1 FROM records WHERE status IS NOT (SELECT status FROM events WHERE record=records.id ORDER BY id DESC LIMIT 1) LIMIT 1',
        )
        .get()
    )
      throw Error('单据状态与审批历史不一致')
    if (
      !db
        .prepare(
          `SELECT 1 FROM people,json_each(permissions)
            WHERE enabled=1 AND username IS NOT NULL AND length(passwordHash)=161
              AND substr(passwordHash,33,1)=':' AND value='root'`,
        )
        .get()
    )
      throw Error('缺少可用总管理员')
  }
  return v
}
function readOnly(file, fn) {
  const db = new DatabaseSync(file, { readOnly: true })
  try {
    db.exec('PRAGMA trusted_schema=OFF')
    return fn(db)
  } finally {
    db.close()
  }
}
export const verifyFile = (file) => readOnly(file, verify)

// Restore data only. Never install SQL schema, views, triggers or sessions from an uploaded file.
export function restoreOnline(db, source, backups) {
  let from
  try {
    from = readOnly(source, (backup) => {
      if (backup.prepare("SELECT 1 FROM sqlite_schema WHERE type IN ('view','trigger') OR sql LIKE 'CREATE VIRTUAL%'").get())
        throw Error('不支持的备份结构')
      return verify(backup)
    })
  } catch {
    throw bad(400, '备份损坏或格式不正确，请选择物资通生成的完整备份')
  }
  if (from < 2) throw bad(400, '网页恢复支持 2.0 及以上的备份，1.0 备份请先离线升级')
  snapshot(db, backups, 'restore')
  db.prepare('ATTACH DATABASE ? AS recovered').run(source)
  try {
    atomic(db, () => {
      db.exec('DELETE FROM sessions; DELETE FROM photos; DELETE FROM events; DELETE FROM records; DELETE FROM people')
      for (const table of ['people', 'records', 'events', 'photos']) {
        if (from === 2 && table === 'photos') continue
        const columns = db.prepare('PRAGMA main.table_info(' + table + ')').all()
          .map((c) => c.name)
          .filter((name) => from !== 2 || table !== 'records' ||
            !['useLocation', 'hasTicket', 'ticketNo', 'returned', 'handler'].includes(name))
          .join(',')
        db.exec(`INSERT INTO main.${table} (${columns}) SELECT ${columns} FROM recovered.${table}`)
      }
      verify(db)
    })
  } catch {
    throw bad(400, '备份数据不兼容或不完整，已回滚，原数据未改变')
  } finally {
    db.exec('DETACH DATABASE recovered')
  }
}

export function copyLive(db, paths) {
  if (['', '-shm', '-wal', '-journal'].some((ext) => existsSync(paths.file + ext)))
    throw bad(409, '目标目录已有数据库或日志，请指定新的数据目录')
  const temp = paths.file + '.' + randomUUID() + '.partial'
  db.prepare('VACUUM INTO ?').run(temp)
  if (verifyFile(temp) !== version) throw Error('数据副本校验失败')
  publish(temp, paths.file)
  return existing(paths.file)
}

function upgradeRecords(db) {
  db.exec(`
    ALTER TABLE records ADD COLUMN useLocation TEXT;
    ALTER TABLE records ADD COLUMN hasTicket INTEGER;
    ALTER TABLE records ADD COLUMN ticketNo TEXT;
    ALTER TABLE records ADD COLUMN returned INTEGER;
    ALTER TABLE records ADD COLUMN handler TEXT;
    CREATE TABLE photos(record INTEGER PRIMARY KEY REFERENCES records(id), photo TEXT NOT NULL);
    PRAGMA user_version=${version};
  `)
  verify(db)
}
export async function migrate(db, initialPassword, fresh = false) {
  const from = fresh ? 0 : verify(db)
  if (from === version) return
  if (from === 2) return atomic(db, () => upgradeRecords(db))
  if (!password.safeParse(initialPassword).success)
    throw Error('请先设置 6 至 12 位 ADMIN_PASSWORD 作为初始总管理员密码')
  const hash = await passwordHash(initialPassword)
  atomic(db, () => {
    if (fresh) db.exec(schema)
    db.exec(`
      DELETE FROM sessions;
      ALTER TABLE people ADD COLUMN username TEXT COLLATE NOCASE;
      ALTER TABLE people ADD COLUMN passwordHash TEXT;
      ALTER TABLE people ADD COLUMN permissions TEXT NOT NULL DEFAULT '[]';
      ALTER TABLE people ADD COLUMN enabled INTEGER NOT NULL DEFAULT 0;
      ALTER TABLE people ADD COLUMN mustChange INTEGER NOT NULL DEFAULT 0;
      CREATE UNIQUE INDEX account_name ON people(username);
      ALTER TABLE records ADD COLUMN phases TEXT NOT NULL DEFAULT '[]';
      ALTER TABLE records ADD COLUMN createdBy INTEGER REFERENCES people(id);
      ALTER TABLE records ADD COLUMN sourceNo TEXT;
      CREATE UNIQUE INDEX imported_records ON records(kind,sourceNo);
      ALTER TABLE events ADD COLUMN actor TEXT NOT NULL DEFAULT '';
      UPDATE records SET createdBy=person;
      INSERT INTO events(record,status,note,created,actor)
        SELECT id,'pending','旧版处理中单据转入审批',strftime('%Y-%m-%dT%H:%M:%fZ','now'),'系统升级' FROM records WHERE status='processing';
      UPDATE records SET status='pending' WHERE status='processing';
      PRAGMA user_version=${version};
      PRAGMA application_id=${appId};
    `)
    insertUser(
      db,
      {
        username: 'admin',
        name: '总管理员',
        department: '系统管理',
        phone: '',
        enabled: true,
        permissions: ['root'],
      },
      hash,
      false,
    )
    upgradeRecords(db)
  })
}

function sync(path) {
  if (process.platform === 'win32' && statSync(path).isDirectory()) return
  const fd = openSync(path, process.platform === 'win32' ? 'r+' : 'r')
  try {
    fsyncSync(fd)
  } finally {
    closeSync(fd)
  }
}
function publish(temp, final) {
  sync(temp)
  renameSync(temp, final)
  sync(dirname(final))
}
export function listBackups(dir) {
  if (!existsSync(dir)) return []
  return readdirSync(dir, { withFileTypes: true })
    .filter((entry) => entry.isFile() && /^stock-(auto|manual|upgrade|restore)-[0-9TZ.-]+-[a-f0-9]{8}\.sqlite$/.test(entry.name))
    .map((entry) => entry.name)
    .map((name) => {
      const st = statSync(join(dir, name))
      return { name, size: st.size, created: st.mtime.toISOString() }
    })
    .sort((a, b) => b.created.localeCompare(a.created))
}
export function snapshot(db, dir, reason = 'manual') {
  mkdirSync(dir, { recursive: true, mode: 0o700 })
  const name =
    'stock-' +
    reason +
    '-' +
    new Date().toISOString().replaceAll(':', '-') +
    '-' +
    randomUUID().slice(0, 8) +
    '.sqlite'
  const file = join(dir, name),
    temp = file + '.partial'
  db.prepare('VACUUM INTO ?').run(temp)
  if (verifyFile(temp) !== versionOf(db)) throw Error('备份版本不匹配')
  publish(temp, file)
  if (reason === 'auto') {
    for (const old of listBackups(dir)
      .filter((f) => f.name.startsWith('stock-auto-'))
      .slice(14))
      unlinkSync(join(dir, old.name))
  }
  return file
}
export function daily(db, dir) {
  const latest = listBackups(dir).find((f) => f.name.startsWith('stock-auto-'))
  if (!latest || Date.now() - Date.parse(latest.created) >= 24 * 3600000)
    return snapshot(db, dir, 'auto')
}

export function existing(file, allowV2 = false) {
  if (!existsSync(file) || !statSync(file).size)
    throw Error('未找到原数据库，请核对 DATA_DIR。仅全新安装可执行 npm run init。')
  const db = connect(file)
  try {
    const v = verify(db)
    if (v !== version && !(allowV2 && v === 2)) throw Error('检测到旧版，请先停服并执行 npm run upgrade')
    return db
  } catch (err) {
    db.close()
    throw err
  }
}

// Stage and verify the entire replacement before changing the live filename.
export async function initialize({ file, dir }, password) {
  if (existsSync(file)) throw Error('数据库已存在，禁止重复初始化')
  mkdirSync(dir, { recursive: true, mode: 0o700 })
  const temp = file + '.' + randomUUID() + '.partial'
  const db = connect(temp)
  try {
    await migrate(db, password, true)
    finishWal(db)
  } finally {
    db.close()
  }
  verifyFile(temp)
  publish(temp, file)
}
function finishWal(db) {
  if (
    db.prepare('PRAGMA wal_checkpoint(TRUNCATE)').get().busy ||
    db.prepare('PRAGMA journal_mode=DELETE').get().journal_mode !== 'delete'
  )
    throw Error('数据库仍在使用，请停服后重试')
}

export async function restore({ file, backups }, source, password) {
  if (!source || resolve(source) === file) throw Error('请提供独立的可信备份文件')
  const temp = file + '.' + randomUUID() + '.partial'
  readOnly(source, (db) => {
    verify(db)
    db.prepare('VACUUM INTO ?').run(temp)
  })
  const staged = connect(temp)
  try {
    await migrate(staged, password)
    staged.exec('DELETE FROM sessions')
    verify(staged)
    finishWal(staged)
  } finally {
    staged.close()
  }
  verifyFile(temp)
  if (existsSync(file)) {
    const current = connect(file)
    try {
      verify(current)
      snapshot(current, backups, 'restore')
      finishWal(current)
    } finally {
      current.close()
    }
  }
  if (['-wal', '-shm', '-journal'].some((ext) => existsSync(file + ext)))
    throw Error('目标目录仍有数据库日志，请保留原目录并恢复到新目录')
  publish(temp, file)
}
