import { useEffect, useRef, useState, type FormEvent } from 'react'
import { ArrowUpRight, Check, CheckCircle2, Plus, Trash2, UserRound } from 'lucide-react'
import {
  api,
  key,
  kinds,
  phases,
  shanghai,
  states,
  today,
  type Details,
  type Kind,
  type Profile,
  type Status,
} from './api'
import { Badge, ErrorText, Type } from './ui'

export function useSubmit(doSubmit: (values: FormData) => Promise<void>) {
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState('')
  const submit = async (e: FormEvent<HTMLFormElement>) => {
    e.preventDefault()
    if (busy) return
    const data = new FormData(e.currentTarget)
    setError('')
    setBusy(true)
    try {
      await doSubmit(data)
    } catch (err) {
      setError((err as Error).message)
    } finally {
      setBusy(false)
    }
  }
  return { submit, busy, error, clearError: () => setError('') }
}
function Required({ children }: { children: string }) {
  return (
    <span>
      {children}
      <i> *</i>
    </span>
  )
}

export function Entry({
  user,
  kind,
  complete,
  onClose,
}: {
  user: Profile
  kind: Kind
  complete: (r: Details) => void
  onClose: () => void
}) {
  const buy = kind === 'purchase'
  const [ids, setIds] = useState([0])
  const next = useRef(1)
  const [requestKey] = useState(key)
  const scroll = useRef<HTMLDivElement>(null)
  const { submit, busy, error, clearError } = useSubmit(async (v) => {
    const selected = v.getAll('phases')
    if (!selected.length) throw Error('请选择至少一个项目分期')
    const items = ids.map((i) => ({
      name: v.get('name' + i),
      spec: v.get('spec' + i),
      qty: Number(v.get('qty' + i)),
      unit: v.get('unit' + i),
    }))
    const row = await api<Details>('/records', {
      requestKey,
      phases: selected,
      kind,
      items,
      purpose: v.get('purpose'),
      ...(buy ? { expected: v.get('expected') || undefined } : { warehouse: v.get('warehouse') }),
    })
    complete(row)
  })
  const add = () => {
    const i = next.current++
    setIds([...ids, i])
    requestAnimationFrame(() =>
      scroll.current?.querySelector<HTMLInputElement>('[name=name' + i + ']')?.focus(),
    )
  }
  return (
    <form onSubmit={submit} className="form-content">
      <div className="modal-body stack" ref={scroll}>
        <div className="person">
          <UserRound size={17} />
          <b>{user.name}</b>
          <span>{user.department}</span>
          {user.phone && user.phone.slice(0, 3) + '****' + user.phone.slice(-4)}
        </div>
        <fieldset className="checks">
          <legend>
            <Required>项目分期</Required> <small>可多选</small>
          </legend>
          <div>
            {phases.map((phase) => (
              <label key={phase}>
                <input type="checkbox" name="phases" value={phase} onChange={clearError} />
                {phase}
              </label>
            ))}
          </div>
        </fieldset>
        {ids.map((i, j) => (
          <section className="item" key={i}>
            <div className="between">
              <h3>物资 {j + 1}</h3>
              {ids.length > 1 && (
                <button
                  type="button"
                  className="delete"
                  onClick={() => setIds(ids.filter((id) => id !== i))}
                >
                  <Trash2 size={15} />
                  移除
                </button>
              )}
            </div>
            <div className="field-grid">
              <label>
                <Required>物资名称</Required>
                <input required name={'name' + i} placeholder="如 A4 复印纸" maxLength={80} />
              </label>
              <label>
                规格型号
                <input name={'spec' + i} placeholder="选填，如 80g" maxLength={100} />
              </label>
              <label>
                <Required>数量</Required>
                <input
                  required
                  name={'qty' + i}
                  type="number"
                  step="0.001"
                  min="0.001"
                  max="99999999"
                  defaultValue="1"
                  inputMode="decimal"
                />
              </label>
              <label>
                <Required>单位</Required>
                <input
                  required
                  name={'unit' + i}
                  maxLength={10}
                  placeholder="如 件、包、个"
                  list="units"
                />
              </label>
            </div>
          </section>
        ))}
        <datalist id="units">
          {['个', '件', '台', '盒', '包', '套', '箱', '支', '卷', '瓶', '千克', '米'].map((u) => (
            <option key={u} value={u} />
          ))}
        </datalist>
        {ids.length < 30 && (
          <button className="add" type="button" onClick={add}>
            <Plus size={17} />
            添加物资
          </button>
        )}
        {buy ? (
          <label>
            期望到货日期（选填）
            <input name="expected" min={today()} type="date" />
          </label>
        ) : (
          <label>
            <Required>领取仓库</Required>
            <input name="warehouse" required maxLength={50} placeholder="请输入实际领取仓库名称" />
          </label>
        )}
        <label>
          <Required>{buy ? '采购用途' : '领取用途'}</Required>
          <textarea
            name="purpose"
            required
            maxLength={500}
            placeholder="简要说明物资的使用场景或项目"
            rows={2}
          />
        </label>
      </div>
      <footer>
        <ErrorText error={error} />
        <div className="buttons">
          <button type="button" className="btn" onClick={onClose}>
            取消
          </button>
          <button className={'btn primary ' + (buy ? '' : 'orange')} disabled={busy}>
            {busy ? '正在提交…' : '提交审批'}
            <ArrowUpRight />
          </button>
        </div>
      </footer>
    </form>
  )
}
export function Success({
  row,
  detail,
  onClose,
}: {
  row: Details
  detail: () => void
  onClose: () => void
}) {
  return (
    <div className="modal-body success">
      <CheckCircle2 size={55} />
      <h2>{kinds[row.kind]}已提交审批</h2>
      <p>登记单号　{row.number}</p>
      <p className="muted">可在「我的申请」查看审批进度</p>
      <div className="buttons">
        <button onClick={detail} className="btn">
          查看详情
        </button>
        <button onClick={onClose} className="btn primary">
          完成
        </button>
      </div>
    </div>
  )
}

export function RecordDetail({
  id,
  admin,
  changed,
  viewer,
}: {
  id: number
  admin: boolean
  viewer: number
  changed: () => void
}) {
  const [row, setRow] = useState<Details>()
  const [error, setError] = useState('')
  const [next, setNext] = useState<Status>()
  const url = (admin ? '/admin' : '') + '/records/' + id
  useEffect(() => {
    api<Details>(url)
      .then(setRow)
      .catch((err) => setError(err.message))
  }, [url])
  const task = useSubmit(async (values) => {
    const data = await api<Details>(url, { from: row?.status, status: next, note: values.get('note') })
    setRow(data)
    setNext(undefined)
    changed()
  })
  if (!row) return <div className="modal-body">{error ? <ErrorText error={error} /> : '正在加载…'}</div>
  const own = viewer === row.person || viewer === row.createdBy
  const active = admin && (row.status === 'pending' || row.status === 'approved')
  const options: Status[] = row.status === 'pending' ? ['approved', 'rejected'] : ['done']
  return (
    <form onSubmit={task.submit} className="form-content">
      <div className="modal-body stack">
        <div className="between">
          <Type kind={row.kind} />
          <Badge status={row.status} />
        </div>
        <dl>
          <dt>登记单号</dt>
          <dd>{row.number}</dd>
          <dt>项目分期</dt>
          <dd>{row.phases.join('、') || '旧版未标注'}</dd>
          {row.sourceNo && (
            <>
              <dt>来源单号</dt>
              <dd>{row.sourceNo}</dd>
            </>
          )}
          <dt>申请时间</dt>
          <dd>{shanghai(row.created)}</dd>
          <dt>申请人</dt>
          <dd>
            {row.name}　{row.department}
          </dd>
          <dt>手机号码</dt>
          <dd>{row.phone ? <a href={'tel:' + row.phone}>{row.phone}</a> : '未填写'}</dd>
          {row.warehouse && (
            <>
              <dt>领取仓库</dt>
              <dd>{row.warehouse}</dd>
            </>
          )}
          {row.expected && (
            <>
              <dt>期望到货</dt>
              <dd>{row.expected}</dd>
            </>
          )}
          <dt>物资用途</dt>
          <dd>{row.purpose}</dd>
        </dl>
        <section>
          <h3>物资清单</h3>
          <ul className="lines">
            {row.items.map((item, i) => (
              <li key={i}>
                <span>
                  {item.name}
                  {item.spec && <small>{item.spec}</small>}
                </span>
                <b>
                  {item.qty} {item.unit}
                </b>
              </li>
            ))}
          </ul>
        </section>
        <section>
          <h3>审批进度</h3>
          <ol className="timeline">
            {row.events.map((ev, i) => (
              <li key={i}>
                <div className="between">
                  <b>
                    {i === 0
                      ? '已提交申请'
                      : String(ev.status) === 'processing'
                        ? '旧版处理中'
                        : states[ev.status]}
                  </b>
                  <time>{shanghai(ev.created)}</time>
                </div>
                {ev.actor && <small>{ev.actor}</small>}
                {ev.note && <p>{ev.note}</p>}
              </li>
            ))}
          </ol>
        </section>
      </div>
      {active && own && (
        <footer>
          <p className="notice">本人申请或导入的单据需由其他有权限的管理员审批。</p>
        </footer>
      )}
      {active && !own && (
        <footer className="stack">
          <div className="choices">
            {options.map((s) => (
              <button
                type="button"
                key={s}
                aria-pressed={s === next}
                className={'btn ' + s}
                onClick={() => setNext(s)}
              >
                {s === 'approved' ? '审批通过' : s === 'done' ? '标记完成' : '驳回'}
              </button>
            ))}
          </div>
          {next && (
            <textarea
              aria-label="处理说明"
              placeholder={
                next === 'rejected' ? '请输入驳回原因（必填）' : '补充处理说明（选填，申请人可见）'
              }
              name="note"
              rows={2}
              maxLength={500}
              required={next === 'rejected'}
            />
          )}
          <ErrorText error={task.error} />
          {next && (
            <button className="btn primary" disabled={task.busy}>
              <Check />
              确认更新为{states[next]}
            </button>
          )}
        </footer>
      )}
    </form>
  )
}
