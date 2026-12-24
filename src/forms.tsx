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
  type PurchaseDetails,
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

export async function preparePhoto(file: File) {
  if (!file.size || file.size > 20 * 1024 * 1024 || !/^image\/(jpeg|png|webp)$/.test(file.type))
    throw Error('请选择 20 MB 以内的 JPG、PNG 或 WebP 照片')
  const img = new Image()
  img.src = URL.createObjectURL(file)
  try {
    await img.decode().catch(() => { throw Error('无法读取照片，请重新选择') })
    const canvas = document.createElement('canvas')
    const scale = Math.min(1, 1600 / Math.max(img.naturalWidth, img.naturalHeight))
    canvas.width = Math.max(1, Math.round(img.naturalWidth * scale))
    canvas.height = Math.max(1, Math.round(img.naturalHeight * scale))
    const ctx = canvas.getContext('2d')
    if (!ctx) throw Error('当前浏览器无法处理照片')
    ctx.fillStyle = 'white'
    ctx.fillRect(0, 0, canvas.width, canvas.height)
    ctx.drawImage(img, 0, 0, canvas.width, canvas.height)
    for (const quality of [0.87, 0.72, 0.5, 0.35]) {
      const url = canvas.toDataURL('image/jpeg', quality)
      if (url.startsWith('data:image/jpeg;') && url.length < 1398000) return url
    }
    throw Error('照片压缩后仍超过 1 MB，请更换照片')
  } finally {
    URL.revokeObjectURL(img.src)
  }
}

function PickupFields() {
  const [ticket, setTicket] = useState('')
  const [handlers, setHandlers] = useState<{ id: number; name: string; department: string; username: string }[]>([])
  const [error, setError] = useState('')
  useEffect(() => {
    api<typeof handlers>('/handlers').then(setHandlers).catch(() => setError('名单加载失败，仍可不选经办人'))
  }, [])
  return (
    <div className="field-grid pickup-fields">
      <label>
        <Required>领取仓库</Required>
        <input name="warehouse" required maxLength={50} placeholder="请输入领取仓库名称" />
      </label>
      <label>
        <Required>使用位置</Required>
        <input name="useLocation" required maxLength={100} placeholder="如 2 号机组配电室" />
      </label>
      <label>
        <Required>是否有工作票</Required>
        <select name="hasTicket" required value={ticket} onChange={(e) => setTicket(e.target.value)}>
          <option value="">请选择</option><option>有</option><option>无</option>
        </select>
      </label>
      {ticket === '有' && (
        <label>
          <Required>工作票编号</Required>
          <input name="ticketNo" required maxLength={80} placeholder="请输入工作票编号" />
        </label>
      )}
      <label>
        <Required>是否退库</Required>
        <select name="returned" required defaultValue="">
          <option value="">请选择</option><option>是</option><option>否</option>
        </select>
      </label>
      <label>
        经办人（选填）
        <select name="handlerId" defaultValue="">
          <option value="">暂不指定</option>
          {handlers.map((h) => (
            <option key={h.id} value={h.id}>{h.name} · {h.department}（{h.username}）</option>
          ))}
        </select>
        {error && <small>{error}</small>}
      </label>
    </div>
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
  const [photo, setPhoto] = useState('')
  const [processing, setProcessing] = useState(false)
  const [photoError, setPhotoError] = useState('')
  const [ids, setIds] = useState([0])
  const next = useRef(1)
  const [requestKey] = useState(key)
  const scroll = useRef<HTMLDivElement>(null)
  const { submit, busy, error, clearError } = useSubmit(async (v) => {
    const selected = v.getAll('phases')
    if (!selected.length) throw Error('请选择至少一个项目分期')
    if (buy && !photo) throw Error('请先附上采购物资照片')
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
      ...(buy ? { expected: v.get('expected') || undefined, photo } : {
        warehouse: v.get('warehouse'), useLocation: v.get('useLocation'),
        hasTicket: v.get('hasTicket') === '有', ticketNo: v.get('ticketNo') || undefined,
        returned: v.get('returned') === '是', handlerId: Number(v.get('handlerId')) || undefined,
      }),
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
          <>
            <label>
              <Required>采购物资照片</Required>
              <input type="file" required accept="image/jpeg,image/png,image/webp"
                disabled={processing || busy}
                onChange={async (e) => {
                  const file = e.target.files?.[0]
                  setPhoto('')
                  setPhotoError('')
                  clearError()
                  if (!file) return
                  setProcessing(true)
                  try { setPhoto(await preparePhoto(file)) }
                  catch (err) { setPhotoError((err as Error).message) }
                  finally { setProcessing(false) }
                }}
              />
              <small>{processing ? '正在处理照片…' : '每单一张，支持 JPG、PNG、WebP，最大 20 MB，上传前自动压缩'}</small>
              <small>所有登录用户都能查看采购明细、用途、照片和进度，请勿填写或上传个人隐私信息。</small>
            </label>
            <ErrorText error={photoError} />
            {photo && <img className="photo-preview" src={photo} alt="采购照片预览" />}
            <label>
              期望到货日期（选填）
              <input name="expected" min={today()} type="date" />
            </label>
          </>
        ) : <PickupFields />}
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
          <button className={'btn primary ' + (buy ? '' : 'orange')} disabled={busy || processing}>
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
  shared,
  changed,
  viewer,
}: {
  id: number
  admin: boolean
  shared: boolean
  viewer: number
  changed: () => void
}) {
  const [row, setRow] = useState<Details | PurchaseDetails>()
  const [error, setError] = useState('')
  const [next, setNext] = useState<Status>()
  const url = (shared ? '/purchases/' : admin ? '/admin/records/' : '/records/') + id
  useEffect(() => {
    api<Details | PurchaseDetails>(url)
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
  const own = 'person' in row && (viewer === row.person || viewer === row.createdBy)
  const active = admin && !shared && (row.status === 'pending' || row.status === 'approved')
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
          {'sourceNo' in row && row.sourceNo && (
            <>
              <dt>来源单号</dt>
              <dd>{row.sourceNo}</dd>
            </>
          )}
          <dt>申请时间</dt>
          <dd>{shanghai(row.created)}</dd>
          {'name' in row ? (
            <>
              <dt>申请人</dt>
              <dd>{row.name}　{row.department}</dd>
              <dt>手机号码</dt>
              <dd>{row.phone ? <a href={'tel:' + row.phone}>{row.phone}</a> : '未填写'}</dd>
            </>
          ) : (
            <><dt>申请部门</dt><dd>{row.department}</dd></>
          )}
          {'warehouse' in row && row.warehouse && (
            <>
              <dt>领取仓库</dt>
              <dd>{row.warehouse}</dd>
              <dt>使用位置</dt><dd>{row.useLocation || '旧版未填写'}</dd>
              <dt>是否有工作票</dt><dd>{row.hasTicket == null ? '旧版未填写' : row.hasTicket ? '有' : '无'}</dd>
              {row.hasTicket && <><dt>工作票编号</dt><dd>{row.ticketNo}</dd></>}
              <dt>是否退库</dt><dd>{row.returned == null ? '旧版未填写' : row.returned ? '是' : '否'}</dd>
              <dt>经办人</dt><dd>{row.handler || '未指定'}</dd>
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
        {row.photo && (
          <section>
            <div className="between">
              <h3>采购物资照片</h3>
              <a className="link" download={row.number + '.jpg'} href={row.photo}>下载照片</a>
            </div>
            <img className="photo-detail" src={row.photo} alt="采购物资照片" />
          </section>
        )}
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
          <h3>{shared ? '采购进度' : '审批进度'}</h3>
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
                {'actor' in ev && ev.actor && <small>{ev.actor}</small>}
                {'note' in ev && ev.note && <p>{ev.note}</p>}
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
