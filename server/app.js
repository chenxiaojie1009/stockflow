import express from 'express'
import { parse, serialize } from 'cookie'
import { fileURLToPath } from 'node:url'
import { z } from 'zod'
import { readFileSync } from 'node:fs'
import { addEvent, addRecord, atomic, issueToken, singleRecord, tokenKey } from './db.js'
import { application, change, filters, people, search } from './records.js'
import {
  approvals,
  allowed,
  bad,
  matches,
  password,
  passwordHash,
  publicUser,
  saveUser,
  username,
  kinds,
} from './accounts.js'
import { listBackups, snapshot, version } from './storage.js'
import { exportRecords, importRecords, template } from './transfer.js'

const release = JSON.parse(readFileSync(new URL('../package.json', import.meta.url), 'utf8')).version
const dist = fileURLToPath(new URL('../dist/', import.meta.url))
// Single-process rate limits for a small internal installation.
function limit(count, period) {
  const buckets = new Map()
  return (req, res, next) => {
    const now = Date.now()
    if (buckets.size > 500) {
      for (const [id, entry] of buckets) if (entry.until <= now) buckets.delete(id)
    }
    const key = req.ip
    if (!buckets.has(key) || buckets.get(key).until <= now) {
      buckets.set(key, { until: now + period, hits: 0 })
    }
    if (++buckets.get(key).hits > count) throw bad(429, '操作过于频繁，请稍后再试')
    next()
  }
}

export function createApp({
  db,
  demo = false,
  secure = false,
  trustedProxy = false,
  backups,
  health = { error: '' },
}) {
  const app = express()
  const api = express.Router()
  const admin = express.Router()
  app.disable('x-powered-by')
  if (trustedProxy) app.set('trust proxy', 1)
  app.use((req, res, next) => {
    res.set({
      'X-Content-Type-Options': 'nosniff',
      'X-Frame-Options': 'DENY',
      'Referrer-Policy': 'no-referrer',
      'Content-Security-Policy':
        "default-src 'self'; img-src 'self' data: blob:; style-src 'self' 'unsafe-inline'; frame-ancestors 'none'; object-src 'none'; base-uri 'none'; form-action 'self'",
    })
    next()
  })
  const cookieName = demo ? 'wzt_demo_v2' : 'wzt_auth_v2'
  const csrf = (req, res, next) => {
    res.set('Cache-Control', 'no-store')
    if (
      !['GET', 'HEAD'].includes(req.method) &&
      (!req.is('application/json') || req.get('x-wzt') !== '1')
    )
      throw bad(403, '无效请求来源')
    req.token = tokenKey(parse(req.headers.cookie || '')[cookieName] || '')
    req.setSession = (person, seconds) => {
      const token = atomic(db, () => {
        db.prepare('DELETE FROM sessions WHERE token=? OR expires<=?').run(req.token, Date.now())
        return seconds ? issueToken(db, person, seconds) : ''
      })
      res.append(
        'Set-Cookie',
        serialize(cookieName, token, {
          maxAge: seconds,
          httpOnly: true,
          sameSite: 'lax',
          secure: secure || req.secure,
          path: '/',
        }),
      )
    }
    next()
  }
  api.use(csrf)
  const lookup = (token) =>
    db
      .prepare(
        `SELECT people.* FROM sessions JOIN people ON people.id=sessions.person
    WHERE sessions.token=? AND sessions.expires>? AND people.enabled=1`,
      )
      .get(token, Date.now())
  api.use(express.json({ limit: '2mb' }))
  api.get('/session', (req, res) => {
    const user = lookup(req.token)
    res.json({ user: user ? publicUser(user) : null, demo })
  })
  api.post('/login', limit(30, 60000), async (req, res) => {
    const data = z.object({ username, password: z.string().max(128) }).parse(req.body)
    const row = db.prepare('SELECT * FROM people WHERE username=?').get(data.username)
    const ok = await matches(data.password, row?.passwordHash)
    if (
      !ok ||
      !row?.enabled ||
      !db
        .prepare('SELECT 1 FROM people WHERE id=? AND passwordHash=? AND enabled=1')
        .get(row.id, row.passwordHash)
    )
      throw bad(401, '账号或密码错误，或账号已停用')
    req.setSession(row.id, 8 * 3600)
    res.json({ ok: true })
  })
  api.post('/logout', (req, res) => {
    req.setSession(null, 0)
    res.json({ ok: true })
  })
  api.use((req, res, next) => {
    const user = lookup(req.token)
    if (!user) throw bad(401, '请登录个人账号')
    req.user = publicUser(user)
    next()
  })
  api.post('/password', limit(20, 60000), async (req, res) => {
    const data = z.object({ current: z.string().max(128), password }).parse(req.body)
    const row = lookup(req.token)
    if (!(await matches(data.current, row.passwordHash))) throw bad(400, '原密码不正确')
    if (data.current === data.password) throw bad(400, '新密码不能和原密码相同')
    const hash = await passwordHash(data.password)
    atomic(db, () => {
      if (!lookup(req.token)) throw bad(401, '登录已过期')
      db.prepare('UPDATE people SET passwordHash=?,mustChange=0 WHERE id=?').run(hash, row.id)
      db.prepare('DELETE FROM sessions WHERE person=?').run(row.id)
    })
    req.setSession(row.id, 8 * 3600)
    res.json({ ok: true })
  })
  api.use((req, res, next) => {
    if (req.user.mustChange) throw bad(403, '请先更改初始密码')
    next()
  })
  function detail(req, res) {
    const row = db.prepare('SELECT person,kind FROM records WHERE id=?').get(req.params.id)
    if (!row || (req.scopes ? !req.scopes.includes(row.kind) : row.person !== req.user.id))
      throw bad(404, '未找到该单据')
    res.json(singleRecord(db, req.params.id))
  }
  api.get('/records', (req, res) =>
    res.json(search(db, { ...filters.parse(req.query), person: req.user.id })),
  )
  api.get('/records/:id', detail)
  api.post('/records', limit(100, 60000), (req, res) => {
    const data = application.parse(req.body)
    if (data.requestKey.startsWith('csv-')) throw bad(400, '无效请求标识')
    if (!allowed(req.user, data.kind)) throw bad(403, '没有该业务的申请权限')
    const id = atomic(db, () => addRecord(db, req.user, data))
    res.json(singleRecord(db, id))
  })
  admin.use((req, res, next) => {
    req.scopes = kinds.filter((kind) => allowed(req.user, approvals[kind]))
    if (!req.scopes.length) throw bad(403, '没有审批权限')
    next()
  })
  function scope(req, kind) {
    if (!req.scopes.includes(kind)) throw bad(403, '没有该业务的管理权限')
    return kind
  }
  function scopedFilters(req) {
    const f = filters.parse(req.query)
    if (f.kind) scope(req, f.kind)
    else if (req.scopes.length === 1) f.kind = req.scopes[0]
    return f
  }
  admin.get('/records', (req, res) => res.json(search(db, scopedFilters(req))))
  admin.get('/records.csv', (req, res) => exportRecords(db, scopedFilters(req), res))
  admin.get('/template/:kind', (req, res) => template(scope(req, req.params.kind), res))
  admin.post('/import/:kind', limit(30, 60000), (req, res) =>
    res.json(importRecords(db, scope(req, req.params.kind), req.user, req.body)),
  )
  admin.get('/records/:id', detail)
  admin.post('/records/:id', (req, res) => {
    const { from, status, note } = change.parse(req.body)
    const updated = atomic(db, () => {
      const row = db.prepare('SELECT * FROM records WHERE id=?').get(req.params.id)
      if (!row) throw bad(404, '未找到该单据')
      scope(req, row.kind)
      if (row.person === req.user.id || row.createdBy === req.user.id)
        throw bad(403, '本人申请或导入的单据需交给其他管理员审批')
      if (row.status !== from) throw bad(409, '单据已更新，请重新查看详情')
      addEvent(db, row.id, status, note, req.user)
      return singleRecord(db, row.id)
    })
    res.json(updated)
  })
  function requireRoot(req) {
    const current = lookup(req.token)
    if (!current || !allowed(publicUser(current), 'root')) throw bad(403, '仅限总管理员')
  }
  admin.use((req, res, next) => {
    requireRoot(req)
    next()
  })
  admin.get('/people', (req, res) => {
    const result = people(db, filters.parse(req.query))
    res.json({ ...result, list: result.list.map(publicUser) })
  })
  async function save(req, res) {
    const id = req.params.id ? z.coerce.number().int().positive().parse(req.params.id) : null
    const saved = await saveUser(db, req.body, id, req.user, () => requireRoot(req))
    res.json({ id: saved })
  }
  admin.post('/people', save)
  admin.post('/people/:id', save)
  admin.get('/system', (req, res) =>
    res.json({
      version: release,
      schema: version,
      backups: listBackups(backups),
      backupError: health.error,
    }),
  )
  admin.post('/backups', limit(8, 60000), (req, res) => {
    snapshot(db, backups)
    res.json({ ok: true })
  })
  admin.get('/backups/:name', (req, res) => {
    if (!listBackups(backups).some((b) => b.name === req.params.name)) throw bad(404, '备份不存在')
    res.download(req.params.name, req.params.name, { root: backups })
  })
  api.use('/admin', admin)
  api.use((req, res) => res.status(404).json({ message: '接口不存在' }))
  app.use('/api', api)
  app.use(express.static(dist, { index: false }))
  app.get(['/', '/records', '/admin', '/admin/people', '/admin/system'], (req, res) => {
    res.set('Cache-Control', 'no-cache').sendFile(dist + 'index.html')
  })
  app.use((err, req, res, next) => {
    if (res.headersSent) return next(err)
    if (err instanceof z.ZodError || err.type === 'entity.parse.failed')
      return res.status(400).json({ message: '请检查填写的内容和格式' })
    if (err.status === 413) return res.status(413).json({ message: '提交内容过长' })
    if (!err.status || err.status >= 500) console.error(err)
    res
      .status(err.status || 500)
      .json({ message: err.status && err.status < 500 ? err.message : '服务器暂时无法处理，请稍后再试' })
  })
  return app
}
