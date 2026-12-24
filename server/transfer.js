import { parse } from 'csv-parse/sync'
import { z } from 'zod'
import { application, kindText, search } from './records.js'
import { addRecord, atomic, inShanghai, tokenKey } from './db.js'
import { allowed, bad, publicUser } from './accounts.js'

const columns = [
  '登记单号',
  '类型',
  '申请账号',
  '所属分期',
  '物资名称',
  '规格型号',
  '数量',
  '单位',
  '用途',
  '期望到货日期',
  '领取仓库',
]
const statuses = { pending: '待审批', approved: '已通过', done: '已完成', rejected: '已驳回' }
function csvLine(values) {
  return (
    values
      .map((value) => {
        const text = String(value ?? '')
        const prefix = /^\s*[=+@\-＝＋＠－\t\r\n]/u.test(text) ? "'" : ''
        return '"' + prefix + text.replaceAll('"', '""') + '"'
      })
      .join(',') + '\r\n'
  )
}
export function template(kind, res) {
  res
    .type('text/csv')
    .attachment(kind + '-template.csv')
    .send('\ufeff' + csvLine(columns))
}
export function exportRecords(db, params, res) {
  const rows = search(db, params, true)
  res.type('text/csv').attachment((params.kind || 'records') + '.csv')
  res.write(
    '\ufeff' +
      csvLine([
        ...columns,
        '申请人',
        '部门',
        '手机号',
        '申请时间',
        '状态',
        '最后操作人',
        '处理说明',
        '导入来源单号',
      ]),
  )
  const event = db.prepare('SELECT note,actor FROM events WHERE record=? ORDER BY id DESC LIMIT 1')
  const account = db.prepare('SELECT username FROM people WHERE id=?')
  for (const row of rows) {
    const last = event.get(row.id)
    const username = account.get(row.person).username
    const phases = JSON.parse(row.phases).join('、')
    for (const item of JSON.parse(row.items)) {
      res.write(
        csvLine([
          row.number,
          kindText[row.kind],
          username,
          phases,
          item.name,
          item.spec,
          item.qty,
          item.unit,
          row.purpose,
          row.expected,
          row.warehouse,
          row.name,
          row.department,
          row.phone,
          inShanghai(row.created),
          statuses[row.status],
          last?.actor,
          last?.note,
          row.sourceNo,
        ]),
      )
    }
  }
  res.end()
}

export function importRecords(db, kind, actor, body) {
  const { csv, confirm } = z
    .object({ csv: z.string().min(1).max(1000000), confirm: z.boolean() })
    .parse(body)
  let lines
  try {
    lines = parse(csv, { bom: true, skip_empty_lines: true, trim: true, max_record_size: 10000 })
  } catch {
    throw bad(400, 'CSV 格式错误，请使用 UTF-8 模板并检查各行列数')
  }
  const header = lines.shift()
  if (!header || new Set(header).size !== header.length || columns.some((c) => !header.includes(c)))
    throw bad(400, '列名不完整，请使用下载的 CSV 模板')
  if (!lines.length || lines.length > 1000) throw bad(400, '每次请导入 1 至 1000 行物资')
  const groups = new Map()
  for (const [i, line] of lines.entries()) {
    const get = (col) => line[header.indexOf(col)].trim()
    const issue = (msg) => bad(400, '第 ' + (i + 2) + ' 行' + msg)
    if (get('类型') !== kindText[kind]) throw issue('类型必须是「' + kindText[kind] + '」')
    const sourceNo = get('登记单号')
    if (!/^[a-zA-Z0-9][a-zA-Z0-9._-]{0,59}$/.test(sourceNo))
      throw issue('登记单号请使用 1 至 60 位字母、数字、点、下划线或短横线')
    const username = get('申请账号').toLowerCase()
    const common = {
      username,
      phases: get('所属分期')
        .split(/[、,，;；|]/)
        .map((s) => s.trim()),
      purpose: get('用途'),
      expected: get('期望到货日期') || undefined,
      warehouse: get('领取仓库') || undefined,
    }
    if ((kind === 'pickup' && common.expected) || (kind === 'purchase' && common.warehouse))
      throw issue('日期或仓库与单据类型不符')
    const existing = groups.get(sourceNo)
    if (existing && JSON.stringify(common) !== JSON.stringify(existing.common))
      throw issue('同一单号的申请人、分期、用途、日期或仓库不一致')
    const group = existing || { common, items: [] }
    group.items.push({
      name: get('物资名称'),
      spec: get('规格型号'),
      qty: Number(get('数量')),
      unit: get('单位'),
    })
    groups.set(sourceNo, group)
  }
  // Confirmation revalidates the whole batch inside the write transaction.
  return atomic(db, () => {
    const already = db.prepare('SELECT 1 FROM records WHERE number=? OR (kind=? AND sourceNo=?)')
    const lookup = db.prepare('SELECT * FROM people WHERE username=? AND enabled=1')
    for (const [sourceNo, { common, items }] of groups) {
      if (already.get(sourceNo, kind, sourceNo))
        throw bad(409, '单号 ' + sourceNo + ' 已存在，本批未导入')
      const applicant = lookup.get(common.username)
      if (!applicant || !allowed(publicUser(applicant), kind))
        throw bad(400, '单号 ' + sourceNo + ' 的申请账号无效或缺少对应申请权限')
      const result = application.safeParse({
        ...common,
        kind,
        items,
        requestKey: 'csv-' + tokenKey(kind + ':' + sourceNo),
      })
      if (!result.success)
        throw bad(400, '单号 ' + sourceNo + ' 请检查分期、用途、日期、仓库及物资明细，每单最多 30 项')
      if (confirm) addRecord(db, applicant, { ...result.data, sourceNo }, undefined, actor)
    }
    return { records: groups.size, items: lines.length }
  })
}
