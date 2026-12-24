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
export const application = z.discriminatedUnion('kind', [
  base.extend({ kind: z.literal('purchase'), expected: z.iso.date().optional() }),
  base.extend({ kind: z.literal('pickup'), warehouse: field(50) }),
])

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

export function search(db, f, csv = false) {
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
    conditions.push(`(instr(lower(number||' '||name||' '||phone||' '||department||' '||purpose||' '||ifnull(warehouse,'')), lower(?))>0
      OR EXISTS (SELECT 1 FROM json_each(records.items) AS item
        WHERE instr(lower(json_extract(item.value,'$.name')||' '||json_extract(item.value,'$.spec')),lower(?))>0))`)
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
  const where = conditions.length ? ' WHERE ' + conditions.join(' AND ') : ''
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
