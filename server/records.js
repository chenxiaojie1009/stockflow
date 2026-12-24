import { z } from 'zod'
import { cleanRecord } from './db.js'

const field = (max) => z.string().trim().min(1).max(max)
const phase = z.enum(['一期', '二期', '三期'])
const base = z.object({
  requestKey: z.string().regex(/^(?:[0-9a-f]{36}|csv-[0-9a-f]{64})$/),
  phases: z
    .array(phase)
    .min(1)
    .max(3)
    .refine((arr) => new Set(arr).size === arr.length)
    .transform((arr) => ['一期', '二期', '三期'].filter((v) => arr.includes(v))),
  purpose: field(500),
  items: z
    .array(
      z.object({
        name: field(80),
        spec: z.string().trim().max(100).default(''),
        qty: z.number().positive().max(99999999).multipleOf(0.001),
        unit: field(10),
      }),
    )
    .min(1)
    .max(30),
})
// The browser decodes and re-encodes image uploads as JPEG. Only expose the image in detail views.
export const photo = z.string().max(1400000).refine((url) => {
  const prefix = 'data:image/jpeg;base64,'
  if (!url.startsWith(prefix)) return false
  const data = Buffer.from(url.slice(prefix.length), 'base64')
  if (data.length > 1024 * 1024 || data.toString('base64') !== url.slice(prefix.length)) return false
  if (data.length < 32 || data.readUInt16BE(0) !== 0xffd8 || data.readUInt16BE(data.length - 2) !== 0xffd9)
    return false
  let frame = false
  for (let i = 2; i + 4 < data.length && data[i] === 255;) {
    const type = data[i + 1], size = data.readUInt16BE(i + 2)
    if (size < 2 || i + size + 2 >= data.length) return false
    if (type === 0xda) return frame && size >= 6
    if ((type === 0xc0 || type === 0xc2) && size >= 11) {
      const h = data.readUInt16BE(i + 5), w = data.readUInt16BE(i + 7)
      frame = h > 0 && w > 0 && h * w <= 16000000
    }
    i += size + 2
  }
  return false
})
export const application = z.discriminatedUnion('kind', [
  base.extend({ kind: z.literal('purchase'), expected: z.iso.date().optional(), photo }),
  base.extend({
    kind: z.literal('pickup'), warehouse: field(50), useLocation: field(100),
    hasTicket: z.boolean(), ticketNo: field(80).optional(), returned: z.boolean(),
    handlerId: z.number().int().positive().optional(),
  }),
]).refine((d) => d.kind !== 'pickup' || d.hasTicket === !!d.ticketNo)

export const kindText = { purchase: '采购需求', pickup: '物资领取' }
export const change = z
  .object({
    from: z.enum(['pending', 'approved']),
    status: z.enum(['approved', 'done', 'rejected']),
    note: z.string().trim().max(500).default(''),
  })
  .refine((d) =>
    d.from === 'pending'
      ? d.status === 'approved' || (d.status === 'rejected' && d.note.length > 0)
      : d.status === 'done',
  )

export const filters = z.object({
  page: z.coerce.number().int().positive().max(1000000).default(1),
  size: z.coerce.number().int().positive().max(50).default(10),
  q: z.string().trim().max(100).optional(),
  kind: z.enum(['purchase', 'pickup']).optional(),
  status: z.enum(['pending', 'approved', 'done', 'rejected']).optional(),
  phase: phase.optional(),
  person: z.coerce.number().int().positive().optional(),
  start: z.iso.date().optional(),
  end: z.iso.date().optional(),
})

function recordWhere(f, shared = false) {
  const conditions = [],
    params = []
  for (const column of ['kind', 'status', 'person']) {
    if (f[column]) {
      conditions.push(column + '=?')
      params.push(f[column])
    }
  }
  if (f.phase) {
    conditions.push('EXISTS(SELECT 1 FROM json_each(phases) WHERE value=?)')
    params.push(f.phase)
  }
  if (f.q) {
    const fields = shared
      ? "number||' '||department||' '||purpose"
      : `number||' '||name||' '||phone||' '||department||' '||purpose||' '||ifnull(warehouse,'')
        ||' '||ifnull(useLocation,'')||' '||ifnull(ticketNo,'')||' '||ifnull(handler,'')`
    conditions.push(`(instr(lower(${fields}), lower(?))>0
      OR EXISTS (SELECT 1 FROM json_each(records.items) AS item
        WHERE instr(lower(json_extract(item.value,'$.name')||' '||ifnull(json_extract(item.value,'$.spec'),'')),lower(?))>0))`)
    params.push(f.q, f.q)
  }
  if (f.start) {
    conditions.push('created>=?')
    params.push(new Date(f.start + 'T00:00:00+08:00').toISOString())
  }
  if (f.end) {
    conditions.push('created<=?')
    params.push(new Date(f.end + 'T23:59:59.999+08:00').toISOString())
  }
  return { where: conditions.length ? ' WHERE ' + conditions.join(' AND ') : '', params }
}

// The shared view has its own field list and search scope, independent of approval permissions.
const purchaseFields = 'id,number,kind,department,items,phases,purpose,expected,created,status'
function purchaseRow(row) {
  return {
    ...row,
    items: JSON.parse(row.items).map(({ name, spec, qty, unit }) => ({ name, spec, qty, unit })),
    phases: JSON.parse(row.phases),
  }
}
export function purchases(db, { page, size, phase, q, start, end, status }) {
  const { where, params } = recordWhere({ kind: 'purchase', phase, q, start, end }, true)
  const counts = { pending: 0, approved: 0, done: 0, rejected: 0 }
  for (const row of db.prepare('SELECT status,count(*) n FROM records' + where + ' GROUP BY status').all(...params)) {
    if (Object.hasOwn(counts, row.status)) counts[row.status] = row.n
  }
  const total = status ? counts[status] : Object.values(counts).reduce((a, b) => a + b, 0)
  const list = db.prepare(`SELECT ${purchaseFields},
    (SELECT created FROM events WHERE record=records.id ORDER BY id DESC LIMIT 1) updated
    FROM records${where}${status ? ' AND status=?' : ''}
    ORDER BY created DESC,id DESC LIMIT ? OFFSET ?`)
    .all(...params, ...(status ? [status] : []), size, (page - 1) * size)
    .map(purchaseRow)
  return { counts, total, list }
}

export function purchaseDetail(db, id) {
  const row = db.prepare(`SELECT ${purchaseFields} FROM records WHERE kind='purchase' AND id=?`).get(id)
  if (!row) return null
  const events = db.prepare('SELECT status,created FROM events WHERE record=? ORDER BY id').all(id)
  const photo = db.prepare('SELECT photo FROM photos WHERE record=?').get(id)?.photo
  return { ...purchaseRow(row), events, photo }
}

export function search(db, f, csv = false) {
  const { where, params } = recordWhere(f)
  const query = 'SELECT * FROM records' + where + ' ORDER BY created DESC,id DESC'
  if (csv) return db.prepare(query).iterate(...params)
  const { total } = db.prepare('SELECT count(*) AS total FROM records' + where).get(...params)
  const list = db
    .prepare(query + ' LIMIT ? OFFSET ?')
    .all(...params, f.size, (f.page - 1) * f.size)
    .map(cleanRecord)
  return { total, list }
}

export function people(db, f) {
  const where = f.q
    ? " WHERE instr(lower(ifnull(username,'')||' '||name||' '||department||' '||phone),lower(?))>0"
    : ''
  const args = f.q ? [f.q] : []
  const { total } = db.prepare('SELECT count(*) AS total FROM people' + where).get(...args)
  const list = db
    .prepare(
      `SELECT id,name,department,phone,created,username,enabled,mustChange,permissions,
    (SELECT count(*) FROM records WHERE person=people.id) AS count FROM people` +
        where +
        ' ORDER BY created DESC,id DESC LIMIT ? OFFSET ?',
    )
    .all(...args, f.size, (f.page - 1) * f.size)
  return { total, list }
}
