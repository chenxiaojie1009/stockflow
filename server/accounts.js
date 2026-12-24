import { randomBytes, scrypt, timingSafeEqual } from 'node:crypto'
import { promisify } from 'node:util'
import { z } from 'zod'
import { atomic } from './db.js'

export const bad = (status, message) => Object.assign(new Error(message), { status })
const derive = promisify(scrypt)
const params = { N: 32768, r: 8, p: 3, maxmem: 64 * 1024 * 1024 }

export async function passwordHash(password) {
  const salt = randomBytes(16).toString('hex')
  const hash = await derive(password, salt, 64, params)
  return salt + ':' + hash.toString('hex')
}

export async function matches(password, stored) {
  const [salt, expected] = (stored || '').split(':')
  const value = await derive(password, salt || 'unknown', 64, params)
  return !!expected && timingSafeEqual(value, Buffer.from(expected, 'hex'))
}

export const kinds = ['purchase', 'pickup']
export const approvals = { purchase: 'approvePurchase', pickup: 'approvePickup' }
export const allowed = (user, permission) =>
  user.permissions.includes('root') || user.permissions.includes(permission)
export const username = z
  .string()
  .trim()
  .toLowerCase()
  .regex(/^[a-z0-9][a-z0-9._-]{2,39}$/)
export const password = z
  .string()
  .min(10)
  .max(128)
  .refine((s) => s.trim().length >= 10)
const accountForm = z.object({
  username,
  name: z.string().trim().min(1).max(32),
  department: z.string().trim().min(1).max(50),
  phone: z
    .string()
    .trim()
    .regex(/^1[3-9]\d{9}$|^$/),
  enabled: z.boolean(),
  permissions: z.array(z.enum(['root', ...kinds, ...Object.values(approvals)])).max(5),
  password: password.optional(),
})
export function publicUser(row) {
  const { id, username, name, department, phone, created, enabled, permissions, mustChange, count } = row
  return {
    id,
    username,
    name,
    department,
    phone,
    created,
    enabled: !!enabled,
    permissions: JSON.parse(permissions),
    mustChange: !!mustChange,
    count,
  }
}
export function insertUser(db, info, hash, reset = true) {
  return db
    .prepare(
      `INSERT INTO people (name,department,phone,created,username,permissions,enabled,passwordHash,mustChange)
    VALUES(?,?,?,?,?,?,?,?,?)`,
    )
    .run(
      info.name,
      info.department,
      info.phone,
      new Date().toISOString(),
      info.username,
      JSON.stringify(info.permissions),
      Number(info.enabled),
      hash,
      Number(reset),
    ).lastInsertRowid
}
export async function saveUser(db, raw, id, actor, check) {
  const data = accountForm.parse(raw)
  const hash = data.password ? await passwordHash(data.password) : null
  return atomic(db, () => {
    check()
    const target = id ? db.prepare('SELECT * FROM people WHERE id=?').get(id) : null
    if (id && !target) throw bad(404, '账号不存在')
    if (!hash && !target?.passwordHash) throw bad(400, '请设置初始密码')
    if (target?.username && target.username !== data.username) throw bad(400, '登录账号不可更改')
    if (actor.id === id && (!data.enabled || !data.permissions.includes('root') || hash))
      throw bad(400, '不能停用自己、取消自己的总管理员权限或在此重置自己的密码')
    if (db.prepare('SELECT 1 FROM people WHERE username=? AND id<>?').get(data.username, id || 0))
      throw bad(409, '账号已存在')
    if (!id) return insertUser(db, data, hash)
    db.prepare(
      `UPDATE people SET username=?,name=?,department=?,phone=?,enabled=?,permissions=?,passwordHash=?,mustChange=? WHERE id=?`,
    ).run(
      data.username,
      data.name,
      data.department,
      data.phone,
      Number(data.enabled),
      JSON.stringify(data.permissions),
      hash || target.passwordHash,
      hash ? 1 : target.mustChange,
      id,
    )
    if (id !== actor.id) db.prepare('DELETE FROM sessions WHERE person=?').run(id)
    return id
  })
}
