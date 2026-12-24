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

const pass = 'unitpass2026'
const photo = 'data:image/jpeg;base64,' + '/9j/4AAQSkZJRgABAQAAAQABAAD/2wCEABALDA4MChAODQ4SERATGCgaGBYWGDEjJR0oOjM9PDkzODdASFxOQERXRTc4UG1RV19iZ2hnPk1xeXBkeFxlZ2MBERISGBUYLxoaL2NCOEJjY2NjY2NjY2NjY2NjY2NjY2NjY2NjY2NjY2NjY2NjY2NjY2NjY2NjY2NjY2NjY2NjY//AABEIAAEAAQMBEQACEQEDEQH/xAGiAAABBQEBAQEBAQAAAAAAAAAAAQIDBAUGBwgJCgsQAAIBAwMCBAMFBQQEAAABfQECAwAEEQUSITFBBhNRYQcicRQygZGhCCNCscEVUtHwJDNicoIJChYXGBkaJSYnKCkqNDU2Nzg5OkNERUZHSElKU1RVVldYWVpjZGVmZ2hpanN0dXZ3eHl6g4SFhoeIiYqSk5SVlpeYmZqio6Slpqeoqaqys7S1tre4ubrCw8TFxsfIycrS09TV1tfY2drh4uPk5ebn6Onq8fLz9PX29/j5+gEAAwEBAQEBAQEBAQAAAAAAAAECAwQFBgcICQoLEQACAQIEBAMEBwUEBAABAncAAQIDEQQFITEGEkFRB2FxEyIygQgUQpGhscEJIzNS8BVictEKFiQ04SXxFxgZGiYnKCkqNTY3ODk6Q0RFRkdISUpTVFVWV1hZWmNkZWZnaGlqc3R1dnd4eXqCg4SFhoeIiYqSk5SVlpeYmZqio6Slpqeoqaqys7S1tre4ubrCw8TFxsfIycrS09TV1tfY2dri4+Tl5ufo6ery8/T19vf4+fr/2gAMAwEAAhEDEQA/APQKAP8A/9k='
const purchase = {
  requestKey: randomBytes(18).toString('hex'),
  kind: 'purchase',
  photo,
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
  useLocation: '一号泵房',
  hasTicket: true,
  ticketNo: 'GZ-426',
  returned: false,
  items: [{ name: '工具箱', qty: 1, unit: '套' }],
}
const temp = {
  username: 'new.staff',
  name: '林雨',
  department: '工程部',
  phone: '13800001200',
  enabled: true,
  permissions: ['purchase', 'pickup'],
  password: '123456',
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
  await employee('/purchases', undefined, 403)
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
test('采购物资对所有登录账号只读，保留进度和照片，隔离领用单与个人信息', async (t) => {
  const { client, db } = await fixture(t)
  const guest = await client(), staff = await client('staff'), buyer = await client('buyer')
  const order = await staff('/records', { ...purchase, expected: '2030-03-05',
    items: [...purchase.items, { name: '签字笔', spec: 'TEST-05', qty: 3, unit: '支' }] })
  const wh = await staff('/records', pickup)
  const path = '/purchases/' + order.id
  await guest('/purchases', undefined, 401)
  await guest(path, undefined, 401)
  db.prepare("UPDATE people SET permissions='[]' WHERE username='keeper'").run()
  const viewer = await client('keeper')
  const list = await viewer('/purchases?kind=pickup&person=9999')
  assert.equal(list.total, 1)
  assert.equal(list.list[0].id, order.id)
  assert.equal(list.list[0].photo, undefined)
  assert.equal(list.list[0].items.length, 2)
  assert.equal(list.list[0].updated, order.created)
  assert.equal(list.counts.pending, 1)
  for (const q of ['TEST-05', '签字笔', order.number, '工程部', '办公'])
    assert.equal((await viewer('/purchases?q=' + encodeURIComponent(q))).total, 1)
  for (const q of [temp.phone, 'staff', '工具箱', 'GZ-426'])
    assert.equal((await viewer('/purchases?q=' + encodeURIComponent(q))).total, 0)
  assert.equal((await viewer('/purchases?phase=' + encodeURIComponent('二期'))).total, 0)
  await viewer('/purchases/' + wh.id, undefined, 404)
  await viewer('/records/' + order.id, undefined, 404)
  await viewer(path, approve, 404)
  await viewer('/admin/records/' + order.id, approve, 403)
  await buyer('/admin/records/' + order.id, approve)
  assert.equal((await viewer('/purchases?status=pending')).total, 0)
  await buyer('/admin/records/' + order.id, finish)
  const item = await viewer(path)
  assert.deepEqual(item.events.map((e) => e.status), ['pending','approved','done'])
  assert.equal(item.photo, photo)
  assert.equal(item.expected, '2030-03-05')
  for (const row of [item, list.list[0]]) {
    for (const field of ['phone', 'name', 'person', 'createdBy', 'requestKey', 'sourceNo'])
      assert(!Object.hasOwn(row, field))
  }
  assert(item.events.every((e) => e.created && !('note' in e) && !('actor' in e)))
  const result = await viewer('/purchases?status=done')
  assert.equal(result.counts.done, 1)
  assert.equal(result.list[0].updated, item.events[2].created)
  assert.equal((await viewer('/records')).total, 0)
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
      (kind === 'pickup' ? '仓库,机房,有,GZ-123,否,keeper' : '') +
      '\r\n'
    const path = '/admin/import/' + kind
    const photos = { 'A-1': photo, 'A-2': photo }
    await root(
      path,
      {
        csv: csv + csv.slice(header.length).replace('A-1', 'A-2').replace(',2,盒', ',0,盒'),
        confirm: true,
        photos,
      },
      400,
    )
    const body = csv + csv.slice(header.length).replace('纸,笔', '文件')
    if (kind === 'purchase') await root(path, { csv: body, confirm: true }, 400)
    assert.deepEqual(await root(path, { csv: body, confirm: false, photos }), { records: 1, items: 2 })
    assert.equal((await staff('/records?kind=' + kind)).total, 0)
    await root(path, { csv: body, confirm: true, photos })
    await root(path, { csv: body, confirm: true, photos }, 409)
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
  assert.equal(verifyFile(download), 3)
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

test('采购照片、工作票条件、选填经办人、按位置和票号检索、恢复后重新登录', async (t) => {
  const { client } = await fixture(t)
  const staff = await client('staff'), root = await client('admin'), keeper = await client('keeper')
  for (const invalid of [undefined, '', 'data:image/jpeg;base64,ZmFrZQ==', 'data:text/html,abc'])
    await staff('/records', { ...purchase, photo: invalid }, 400)
  const order = await staff('/records', purchase)
  assert.equal(order.photo, photo)
  assert.equal((await staff('/records')).list[0].photo, undefined)
  await keeper('/admin/records/' + order.id, undefined, 404)
  for (const invalid of [{ ticketNo: '' }, { hasTicket: false }, { returned: undefined },
    { useLocation: '  ' }, { handlerId: 9999 }])
    await staff('/records', { ...pickup, ...invalid }, 400)
  const handler = (await staff('/handlers')).find((h) => h.username === 'keeper')
  assert.equal(handler.phone, undefined)
  const item = await staff('/records', { ...pickup, handlerId: handler.id })
  assert.equal(item.handler, 'keeper (keeper)')
  assert.equal(item.returned, false)
  assert.equal((await staff('/records?q=GZ-426')).total, 1)
  assert.equal((await staff('/records?q=' + encodeURIComponent('泵房'))).total, 1)
  assert.match(await keeper('/admin/records.csv'), /GZ-426/)
  await root('/admin/backups', {})
  const { name } = (await root('/admin/system')).backups[0]
  const noTicket = await staff('/records', {
    ...pickup, hasTicket: false, ticketNo: undefined, requestKey: 'f'.repeat(36),
  })
  assert.equal(noTicket.handler, null)
  await keeper('/admin/restore', { name, confirm: true }, 403)
  await root('/admin/restore', { name }, 400)
  await root('/admin/restore', { name: '../foo', confirm: true }, 404)
  await root('/admin/restore', { name, confirm: true })
  await staff('/records', undefined, 401)
  const again = await client('staff')
  assert.equal((await again('/records')).total, 2)
  assert.equal((await again('/records/' + order.id)).photo, photo)
})

test('6 位数字和 12 位密码可用，拒绝 5 位和 13 位，保留旧长密码登录', async (t) => {
  const { client, db } = await fixture(t)
  const root = await client('admin')
  for (const value of ['12345', '1234567890123']) {
    await root('/admin/people', { ...temp, password: value }, 400)
    await root('/password', { current: pass, password: value }, 400)
  }
  const legacy = 'old-long-password'
  db.prepare('UPDATE people SET passwordHash=? WHERE username=?').run(await passwordHash(legacy), 'staff')
  const staff = await client('staff', legacy)
  await staff('/password', { current: legacy, password: '123456' })
  await client('staff', '123456')
})
