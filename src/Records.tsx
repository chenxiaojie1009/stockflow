import { useEffect, useState } from 'react'
import {
  ChevronDown,
  ChevronLeft,
  ChevronRight,
  Download,
  RefreshCw,
  Search,
  X,
  Upload,
  UserPlus,
} from 'lucide-react'
import {
  api,
  kinds,
  states,
  shanghai,
  scope,
  permissions,
  type Person,
  type Row,
  type Page,
} from './api'
import { Badge, Empty, ErrorText, Type } from './ui'

type Filters = { phase: string; q: string; kind: string; status: string; start: string; end: string }
const blank: Filters = { phase: '', q: '', kind: '', status: '', start: '', end: '' }
type Props = {
  mode: 'recent' | 'mine' | 'admin' | 'people'
  version: number
  user: Person
  edit: (p?: Person) => void
  onImport: () => void
  details: (id: number) => void
  all: () => void
  person?: Person
  see: (p?: Person) => void
}

function PeopleTable({ list, see, edit }: { list: Person[]; see: Props['see']; edit: Props['edit'] }) {
  return (
    <>
      <div className="table-area desktop">
        <table className="people">
          <thead>
            <tr>
              {['姓名 / 账号', '部门 / 手机号', '业务权限', '账号状态', '单据', '操作'].map((h) => (
                <th key={h}>{h}</th>
              ))}
            </tr>
          </thead>
          <tbody>
            {list.map((p) => (
              <tr key={p.id} onClick={() => edit(p)}>
                <td>
                  {p.name}
                  <small>{p.username || '旧版未开通'}</small>
                </td>
                <td>
                  {p.department}
                  <small>{p.phone}</small>
                </td>
                <td className="perm-cell">
                  {p.permissions.map((k) => permissions[k]).join(' · ') || '未分配'}
                </td>
                <td>{!p.enabled ? '已停用' : p.mustChange ? '待修改密码' : '正常'}</td>
                <td>
                  <button
                    className="link"
                    onClick={(e) => {
                      e.stopPropagation()
                      see(p)
                    }}
                  >
                    {p.count} 笔
                  </button>
                </td>
                <td>
                  <button className="link">{p.username ? '编辑' : '开通'}</button>
                </td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>
      <ul className="mobile order-list">
        {list.map((p) => (
          <li key={p.id}>
            <button onClick={() => edit(p)}>
              <div className="between line-name">
                <b className="ellipsis">
                  {p.name} · {p.department}
                </b>
                <span className="link">{p.username ? '编辑' : '开通'}</span>
              </div>
              <div className="between">
                <span>{p.username || '旧版账号'}</span>
                <span>{p.enabled ? '正常' : '已停用'}</span>
              </div>
            </button>
            <button className="link person-records" onClick={() => see(p)}>
              查看 {p.count} 笔单据
            </button>
          </li>
        ))}
      </ul>
    </>
  )
}
function RecordTable({
  list,
  admin,
  details,
}: {
  list: Row[]
  admin: boolean
  details: Props['details']
}) {
  return (
    <>
      <div className="table-area desktop">
        <table className={'orders ' + (admin ? 'admin-table' : '')}>
          <thead>
            <tr>
              <th>登记单号</th>
              <th>申请类型</th>
              {admin && <th>申请人</th>}
              <th>物资名称</th>
              <th>数量</th>
              <th>申请时间</th>
              <th>审批状态</th>
              <th>操作</th>
            </tr>
          </thead>
          <tbody>
            {list.map((r) => (
              <tr key={r.id} onClick={() => details(r.id)}>
                <td className="serial">{r.number}</td>
                <td>
                  <Type kind={r.kind} />
                  <small>{r.phases.join('、') || '旧版未标注'}</small>
                </td>
                {admin && (
                  <td>
                    <div className="ellipsis" title={r.name + ' · ' + r.department}>
                      {r.name}
                      <small>{r.department}</small>
                    </div>
                  </td>
                )}
                <td>
                  <span className="item-cell">
                    <span className="ellipsis" title={r.items.map((i) => i.name).join('、')}>
                      {r.items[0].name}
                    </span>
                    {r.items.length > 1 && <small>等 {r.items.length} 项</small>}
                  </span>
                </td>
                <td>{r.items.length === 1 ? r.items[0].qty + ' ' + r.items[0].unit : '多项'}</td>
                <td className="time">{shanghai(r.created)}</td>
                <td>
                  <Badge status={r.status} />
                </td>
                <td>
                  <button className="link">
                    {admin && r.status === 'pending'
                      ? '审批'
                      : admin && r.status === 'approved'
                        ? '完成'
                        : '详情'}
                  </button>
                </td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>
      <ul className="mobile order-list">
        {list.map((r) => (
          <li key={r.id}>
            <button onClick={() => details(r.id)}>
              <div className="between">
                <Type kind={r.kind} />
                <small>{r.phases.join('、')}</small>
                <Badge status={r.status} />
              </div>
              <div className="between line-name">
                <b className="ellipsis">{r.items[0].name}</b>
                <span>
                  {r.items.length > 1
                    ? '等 ' + r.items.length + ' 项'
                    : '× ' + r.items[0].qty + ' ' + r.items[0].unit}
                </span>
              </div>
              <div className="between">
                <span className="ellipsis">{admin ? r.name + ' · ' + r.department : r.number}</span>
                <time>{shanghai(r.created)}</time>
              </div>
            </button>
          </li>
        ))}
      </ul>
    </>
  )
}
function Select({
  title,
  value,
  options,
  change,
}: {
  title: string
  value: string
  options: Record<string, string>
  change: (v: string) => void
}) {
  return (
    <div className="select">
      <select value={value} aria-label={title} onChange={(e) => change(e.target.value)}>
        <option value="">{title}</option>
        {Object.entries(options).map(([k, v]) => (
          <option key={k} value={k}>
            {v}
          </option>
        ))}
      </select>
      <ChevronDown size={15} />
    </div>
  )
}

export default function Records({
  mode,
  user,
  edit,
  onImport,
  details,
  version,
  all,
  person,
  see,
}: Props) {
  const recent = mode === 'recent',
    people = mode === 'people',
    admin = mode === 'admin' || people
  const [data, setData] = useState<Page<Row | Person>>()
  const [filter, setFilter] = useState(blank)
  const [term, setTerm] = useState('')
  const [page, setPage] = useState(1)
  const [refresh, setRefresh] = useState(0)
  const [error, setError] = useState('')
  const [exporting, setExporting] = useState(false)
  const size = recent ? 5 : 10

  const params = new URLSearchParams({ page: String(page), size: String(size) })
  for (const [k, v] of Object.entries(filter)) if (v) params.set(k, v)
  if (admin && !people && person) params.set('person', String(person.id))
  const url = (admin ? '/admin' : '') + (people ? '/people' : '/records') + '?' + params
  const change = (f: Partial<Filters>) => {
    setFilter((v) => ({ ...v, ...f }))
    setPage(1)
  }
  useEffect(() => {
    const t = setTimeout(() => {
      if (term !== filter.q) change({ q: term })
    }, 280)
    return () => clearTimeout(t)
  }, [term, filter.q])
  useEffect(() => {
    const controller = new AbortController()
    setError('')
    api<Page<Row | Person>>(url, undefined, controller.signal)
      .then((result) => {
        if (controller.signal.aborted) return
        if (!result.list.length && page > 1) setPage(Math.max(1, Math.ceil(result.total / size)))
        else setData(result)
      })
      .catch((err) => {
        if (!controller.signal.aborted) setError(err.message)
      })
    return () => controller.abort()
  }, [url, refresh, page, size, version])
  const reset = () => {
    setTerm('')
    change(blank)
  }
  const reload = () => setRefresh((n) => n + 1)
  async function download() {
    setExporting(true)
    try {
      const resp = await fetch('/api/admin/records.csv?' + params)
      if (resp.status === 401) window.dispatchEvent(new Event('session-expired'))
      if (!resp.ok) throw Error()
      const a = document.createElement('a')
      a.href = URL.createObjectURL(await resp.blob())
      a.download = '物资登记明细.csv'
      a.click()
      setTimeout(() => URL.revokeObjectURL(a.href), 30000)
    } catch {
      setError('导出失败，请刷新后重试')
    } finally {
      setExporting(false)
    }
  }
  const filtered = Object.values(filter).some(Boolean)
  const pageCount = Math.ceil((data?.total || 0) / size)
  return (
    <section className={'panel records ' + mode}>
      {recent ? (
        <div className="between recent-head">
          <h2>最近申请</h2>
          <button className="see-all" onClick={all}>
            查看全部
            <ChevronRight size={16} />
          </button>
        </div>
      ) : (
        <div className="filters">
          {person && mode === 'admin' && (
            <div className="restrict">
              <button onClick={() => see()}>
                申请人　{person.name}
                <X size={16} />
              </button>
            </div>
          )}
          <div className="search">
            <Search size={17} />
            <input
              value={term}
              maxLength={100}
              type="search"
              aria-label="搜索"
              onChange={(e) => setTerm(e.target.value)}
              placeholder={
                people
                  ? '搜索账号、姓名、部门或手机号'
                  : admin
                    ? '搜索单号、申请人或物资'
                    : '搜索登记单号或物资名称'
              }
            />
          </div>
          {!people && (
            <>
              <Select
                title="全部类型"
                value={filter.kind}
                options={admin ? Object.fromEntries(scope(user).map((k) => [k, kinds[k]])) : kinds}
                change={(kind) => change({ kind })}
              />
              <Select
                title="全部状态"
                value={filter.status}
                options={states}
                change={(status) => change({ status })}
              />
              <Select
                title="全部分期"
                value={filter.phase}
                options={{ 一期: '一期', 二期: '二期', 三期: '三期' }}
                change={(phase) => change({ phase })}
              />
              <div className="range">
                <input
                  aria-label="开始日期"
                  data-placeholder="开始日期"
                  className={!filter.start ? 'blank' : ''}
                  type="date"
                  value={filter.start}
                  max={filter.end || undefined}
                  onChange={(e) => change({ start: e.target.value })}
                />
                <span>至</span>
                <input
                  aria-label="结束日期"
                  data-placeholder="结束日期"
                  className={!filter.end ? 'blank' : ''}
                  type="date"
                  value={filter.end}
                  min={filter.start || undefined}
                  onChange={(e) => change({ end: e.target.value })}
                />
              </div>
            </>
          )}
          <button className="icon-btn" onClick={reload} aria-label="刷新" title="刷新">
            <RefreshCw size={17} />
          </button>
          {filtered && (
            <button className="link" onClick={reset}>
              重置
            </button>
          )}
          {people && (
            <button className="btn primary export" onClick={() => edit()}>
              <UserPlus />
              新增账号
            </button>
          )}
          {mode === 'admin' && (
            <button onClick={onImport} className="btn">
              <Upload />
              导入 CSV
            </button>
          )}
          {mode === 'admin' && (
            <button disabled={exporting || term !== filter.q} className="btn export" onClick={download}>
              <Download />
              导出 CSV
            </button>
          )}
        </div>
      )}
      {error ? (
        <div className="empty">
          <ErrorText error={error} />
          <button className="link" onClick={reload}>
            重试
          </button>
        </div>
      ) : !data ? (
        <div className="empty">正在加载…</div>
      ) : data.list.length === 0 ? (
        <Empty
          text={
            filtered
              ? '没有符合条件的记录'
              : people
                ? '暂无账号'
                : recent
                  ? '提交申请后，可在这里查看审批进度'
                  : '暂无申请记录'
          }
          action={
            filtered ? (
              <button className="link" onClick={reset}>
                清除筛选
              </button>
            ) : null
          }
        />
      ) : people ? (
        <PeopleTable edit={edit} list={data.list as Person[]} see={see} />
      ) : (
        <RecordTable list={data.list as Row[]} admin={admin} details={details} />
      )}
      {!recent && !!data?.total && (
        <div className="pager">
          <span>共 {data.total} 条</span>
          <button
            className="icon-btn"
            aria-label="上一页"
            disabled={page === 1}
            onClick={() => setPage(page - 1)}
          >
            <ChevronLeft size={17} />
          </button>
          {page} / {pageCount}
          <button
            className="icon-btn"
            aria-label="下一页"
            disabled={page >= pageCount}
            onClick={() => setPage(page + 1)}
          >
            <ChevronRight size={17} />
          </button>
        </div>
      )}
    </section>
  )
}
