import { DatabaseSync } from 'node:sqlite'
import { createHash, randomBytes } from 'node:crypto'

export function connect(file) {
  const db = new DatabaseSync(file)
  db.exec(
    'PRAGMA busy_timeout=5000; PRAGMA foreign_keys=ON; PRAGMA trusted_schema=OFF; PRAGMA journal_mode=WAL; PRAGMA synchronous=FULL;',
  )
  if (
    db.prepare('PRAGMA synchronous').get().synchronous !== 2 ||
    (file !== ':memory:' && db.prepare('PRAGMA journal_mode').get().journal_mode !== 'wal')
  )
    throw Error('存储不支持所需的 WAL / FULL 持久化模式')
  return db
}

export function atomic(db, action) {
  db.exec('BEGIN IMMEDIATE')
  try {
    const result = action()
    db.exec('COMMIT')
    return result
  } catch (error) {
    db.exec('ROLLBACK')
    throw error
  }
}

export const tokenKey = (token) => createHash('sha256').update(token).digest('hex')
export function issueToken(db, person, lifetime) {
  const token = randomBytes(32).toString('hex')
  db.prepare('INSERT INTO sessions VALUES (?,?,?)').run(
    tokenKey(token),
    person,
    Date.now() + lifetime * 1000,
  )
  return token
}

export function inShanghai(date) {
  return new Date(Date.parse(date) + 8 * 3600000).toISOString().slice(0, 19).replace('T', ' ')
}

export function addRecord(db, user, data, created = new Date().toISOString(), actor = user) {
  const existing = db
    .prepare('SELECT id FROM records WHERE person=? AND requestKey=?')
    .get(user.id, data.requestKey)
  if (existing) return existing.id
  const id = db
    .prepare(
      `INSERT INTO records
      (person,name,department,phone,kind,items,purpose,expected,warehouse,created,status,requestKey,phases,createdBy,sourceNo)
      VALUES (?,?,?,?,?,?,?,?,?,?,?,?,?,?,?)`,
    )
    .run(
      user.id,
      user.name,
      user.department,
      user.phone,
      data.kind,
      JSON.stringify(data.items),
      data.purpose,
      data.expected || null,
      data.warehouse || null,
      created,
      'pending',
      data.requestKey,
      JSON.stringify(data.phases),
      actor.id,
      data.sourceNo || null,
    ).lastInsertRowid
  const prefix = data.kind === 'purchase' ? 'CG' : 'LY'
  const day = inShanghai(created).slice(0, 10).replaceAll('-', '')
  db.prepare('UPDATE records SET number=? WHERE id=?').run(
    prefix + day + String(id).padStart(4, '0'),
    id,
  )
  db.prepare('INSERT INTO events(record,status,note,created,actor) VALUES (?,?,?,?,?)').run(
    id,
    'pending',
    data.sourceNo ? '批量导入 ' + data.sourceNo : '',
    created,
    who(actor),
  )
  return id
}

function who(actor) {
  return actor.name + ' (' + actor.username + ')'
}
export function addEvent(db, id, status, note, actor, time = new Date().toISOString()) {
  db.prepare('UPDATE records SET status=? WHERE id=?').run(status, id)
  db.prepare('INSERT INTO events(record,status,note,created,actor) VALUES (?,?,?,?,?)').run(
    id,
    status,
    note,
    time,
    who(actor),
  )
}

export function cleanRecord(row) {
  const { requestKey, ...record } = row
  return { ...record, items: JSON.parse(record.items), phases: JSON.parse(record.phases) }
}

export function singleRecord(db, id) {
  const record = db.prepare('SELECT * FROM records WHERE id=?').get(id)
  const events = db
    .prepare('SELECT status, note, created,actor FROM events WHERE record=? ORDER BY id')
    .all(id)
  return { ...cleanRecord(record), events }
}
