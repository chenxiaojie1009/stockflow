import { test } from 'node:test'
import assert from 'node:assert/strict'
import { randomBytes } from 'node:crypto'
import { once } from 'node:events'
import { mkdtempSync, rmSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import { connect } from '../server/db.js'
import { createApp } from '../server/app.js'
import { migrate, verifyFile, restore, existing } from '../server/storage.js'
import { insertUser, passwordHash } from '../server/accounts.js'

const pass = 'unit-test-password'
const purchase = {
  requestKey: randomBytes(18).toString('hex'),
  kind: 'purchase',
  phases: ['三期', '一期'],
  purpose: '办公',
  items: [{ name: '复印纸', qty: 1.25, unit: '包' }],
}
const pickup = {
  ...purchase,
  requestKey: randomBytes(18).toString('hex'),
  kind: 'pickup',
  phases: ['二期'],
  warehouse: '南仓',
  items: [{ name: '工具箱', qty: 1, unit: '套' }],
}
const temp = {
  username: 'new.staff',
  name: '林雨',
  department: '工程部',
  phone: '13800001200',
  enabled: true,
  permissions: ['purchase', 'pickup'],
  password: 'password-for-test',
}
const approve = { from: 'pending', status: 'approved', note: '同意' }
const finish = { from: 'approved', status: 'done' }
async function fixture(t) {
  const db = connect(':memory:')
  const dir = mkdtempSync(join(process.cwd(), '.test-db-'))
  await migrate(db, pass, true)
  const hash = await passwordHash(pass)
  for (const [username, permissions] of Object.entries({
    staff: ['purchase', 'pickup'],
    buyer: ['purchase', 'approvePurchase'],
    keeper: ['pickup', 'approvePickup'],
    both: ['approvePurchase', 'approvePickup'],
  })) {
    insertUser(db, { ...temp, username, name: username, permissions }, hash, false)
  }
  const app = createApp({ db, backups: dir })
  const server = app.listen(0, '127.0.0.1')
  await once(server, 'listening')
  t.after(() => {
    server.close()
    db.close()
    rmSync(dir, { recursive: true, force: true })
  })
  const origin = 'http://127.0.0.1:' + server.address().port
  async function client(username, password = pass) {
    let cookie = ''
    async function send(path, body, expected = 200) {
      const res = await fetch(origin + '/api' + path, {
        method: body ? 'POST' : 'GET',
        headers: { cookie, 'content-type': 'application/json', 'x-wzt': '1' },
        body: body ? JSON.stringify(body) : undefined,
      })
      if (res.headers.has('set-cookie')) cookie = res.headers.get('set-cookie').split(';')[0]
      if (res.status !== expected)
        assert.fail(path + ' expected ' + expected + ' got ' + res.status + ' ' + (await res.text()))
      if (res.headers.get('content-type').includes('application/json')) return res.json()
      if (path.includes('backups/')) return Buffer.from(await res.arrayBuffer())
      return res.text()
    }
    if (username) await send('/login', { username, password })
    return send
  }
  return { client, origin, db, dir }
}

test('登录与强制改密、停用会话、唯一账号、取消旧版入口', async (t) => {
  const { client, origin } = await fixture(t)
  const guest = await client()
  await guest('/records', undefined, 401)
  await guest('/profile', {}, 401)
  assert.equal((await fetch(origin + '/join')).status, 404)
  assert.equal(
    (
      await fetch(origin + '/api/login', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: '{}',
      })
    ).status,
    403,
  )
  await guest('/login', { username: 'admin', password: 'incorrect' }, 401)
  const root = await client('admin')
  const { id } = await root('/admin/people', temp)
  await root('/admin/people', { ...temp, username: 'New.Staff' }, 409)
  const employee = await client(temp.username, temp.password)
  assert.equal((await employee('/session')).user.mustChange, true)
  await employee('/records', purchase, 403)
  await employee('/password', { current: 'wrong', password: pass }, 400)
  await employee('/password', { current: temp.password, password: pass })
  assert.equal((await employee('/session')).user.mustChange, false)
  await employee('/records', purchase)
  await root('/admin/people/' + id, { ...temp, enabled: false, password: undefined })
  await employee('/records', undefined, 401)
  await guest('/login', { username: temp.username, password: pass }, 401)
  await root('/admin/people/1', { ...temp, username: 'admin', enabled: false }, 400)
  await root('/logout', {})
  await root('/admin/people', undefined, 401)
})
test('两类表单必须选分期，允许多选，验证数量和仓库，重复提交不重建', async (t) => {
  const { client } = await fixture(t)
  const staff = await client('staff')
  for (const d of [purchase, pickup]) {
    for (const phases of [[], ['四期'], ['一期', '一期'], undefined])
      await staff('/records', { ...d, phases }, 400)
    await staff('/records', { ...d, items: [{ ...d.items[0], qty: 0 }] }, 400)
  }
  await staff('/records', { ...pickup, warehouse: ' ' }, 400)
  const item = await staff('/records', { ...purchase, status: 'approved', person: 1 })
  assert.equal(item.status, 'pending')
  assert.equal(item.person, 2)
  assert.equal((await staff('/records', purchase)).id, item.id)
  assert.deepEqual(item.phases, ['一期', '三期'])
  await staff('/records', pickup)
  const matches = await staff('/records?phase=' + encodeURIComponent('三期'))
  assert.equal(matches.total, 1)
  assert.equal(matches.list[0].id, item.id)
  assert.equal((await staff('/records?size=1&page=2')).list.length, 1)
  assert.equal((await staff('/records?end=2000-01-01')).total, 0)
})
test('分权覆盖提交、本人数据、审批列表、导出、详情、账号和备份', async (t) => {
  const { client } = await fixture(t)
  const staff = await client('staff'),
    buyer = await client('buyer'),
    keeper = await client('keeper'),
    both = await client('both')
  const req = await staff('/records', purchase),
    wh = await staff('/records', pickup)
  await buyer('/records', pickup, 403)
  await keeper('/records', purchase, 403)
  await staff('/admin/records', undefined, 403)
  await both('/records', purchase, 403)
  assert.equal((await buyer('/records?person=' + req.person)).total, 0)
  await buyer('/records/' + req.id, undefined, 404)
  assert.equal((await both('/admin/records')).total, 2)
  for (const [actor, item, denied] of [
    [buyer, req, wh],
    [keeper, wh, req],
  ]) {
    assert.equal((await actor('/admin/records')).total, 1)
    await actor('/admin/records?kind=' + denied.kind, undefined, 403)
    await actor('/admin/records/' + denied.id, undefined, 404)
    await actor('/admin/records/' + denied.id, approve, 403)
    await actor('/admin/records.csv?kind=' + denied.kind, undefined, 403)
    await actor('/admin/import/' + denied.kind, {}, 403)
    for (const u of ['/admin/people', '/admin/system', '/admin/backups/file'])
      await actor(u, undefined, 403)
    await actor('/admin/backups', {}, 403)
    const exportText = await actor('/admin/records.csv')
    assert(exportText.includes(item.number) && !exportText.includes(denied.number))
  }
})
test('审批不得越级、不得自批、并发写入仅一次生效，审批人可追溯', async (t) => {
  const { client } = await fixture(t)
  const buyer = await client('buyer'),
    root = await client('admin'),
    staff = await client('staff')
  const self = await buyer('/records', purchase)
  await buyer('/admin/records/' + self.id, approve, 403)
  const item = await staff('/records', purchase)
  const path = '/admin/records/' + item.id
  await root(path, { from: 'pending', status: 'done' }, 400)
  await root(path, { from: 'pending', status: 'rejected', note: ' ' }, 400)
  await buyer(path, approve)
  await root(path, approve, 409)
  await root(path, finish)
  await root(path, finish, 409)
  const rec = await staff('/records/' + item.id)
  assert.deepEqual(
    rec.events.map((e) => e.status),
    ['pending', 'approved', 'done'],
  )
  assert.match(rec.events[1].actor, /buyer/)
  assert.match(rec.events[2].actor, /admin/)
  const other = await staff('/records', pickup)
  await root('/admin/records/' + other.id, { from: 'pending', status: 'rejected', note: '请更正仓库' })
  assert.equal((await staff('/records?status=rejected')).total, 1)
})
test('两个模块的模板、批量导入、分组、预检、事务回滚、去重与导出', async (t) => {
  const { client } = await fixture(t)
  const root = await client('admin'),
    staff = await client('staff'),
    both = await client('both')
  for (const kind of ['purchase', 'pickup']) {
    const header = await root('/admin/template/' + kind)
    const csv =
      header +
      'A-1,' +
      (kind === 'purchase' ? '采购需求' : '物资领取') +
      ',staff,一期、三期,"纸,笔",,2,盒,=1+1,,' +
      (kind === 'pickup' ? '仓库' : '') +
      '\r\n'
    const path = '/admin/import/' + kind
    await root(
      path,
      {
        csv: csv + csv.slice(header.length).replace('A-1', 'A-2').replace(',2,盒', ',0,盒'),
        confirm: true,
      },
      400,
    )
    const body = csv + csv.slice(header.length).replace('纸,笔', '文件')
    assert.deepEqual(await root(path, { csv: body, confirm: false }), { records: 1, items: 2 })
    assert.equal((await staff('/records?kind=' + kind)).total, 0)
    await root(path, { csv: body, confirm: true })
    await root(path, { csv: body, confirm: true }, 409)
    const row = (await staff('/records?kind=' + kind)).list[0]
    assert.equal(row.status, 'pending')
    assert.equal(row.items.length, 2)
    await root('/admin/records/' + row.id, approve, 403)
    await both('/admin/records/' + row.id, approve)
    const output = await root('/admin/records.csv?kind=' + kind)
    assert(output.includes("'=1+1") && output.includes('一期、三期') && output.includes('已通过'))
  }
})
test('总管理员可以创建、列出和下载经校验的快照', async (t) => {
  const { client, dir } = await fixture(t)
  const root = await client('admin'),
    staff = await client('staff')
  const order = await staff('/records', purchase)
  await root('/admin/records/' + order.id, approve)
  await root('/admin/backups', {})
  const info = await root('/admin/system')
  assert.equal(info.backups.length, 1)
  const bytes = await root('/admin/backups/' + info.backups[0].name)
  assert.equal(bytes.subarray(0, 15).toString(), 'SQLite format 3')
  const download = join(dir, 'download.sqlite')
  writeFileSync(download, bytes)
  assert.equal(verifyFile(download), 2)
  const file = join(dir, 'restored.sqlite')
  await restore({ file, backups: dir }, download)
  const recovered = existing(file)
  assert.equal(recovered.prepare('SELECT count(*) n FROM people').get().n, 5)
  assert.equal(
    recovered.prepare('SELECT status FROM records WHERE id=?').get(order.id).status,
    'approved',
  )
  assert.equal(recovered.prepare('SELECT count(*) n FROM events').get().n, 2)
  assert.equal(recovered.prepare('SELECT count(*) n FROM sessions').get().n, 0)
  recovered.close()
  await root('/admin/backups/invalid.sqlite', undefined, 404)
})
