import { useState, useEffect } from 'react'
import {
  UserRound,
  LockKeyhole,
  Eye,
  EyeOff,
  ArrowRight,
  Download,
  DatabaseBackup,
  FileUp,
  ShieldCheck,
  HardDriveDownload,
  PackageCheck,
} from 'lucide-react'
import { api, permissions, scope, kinds, shanghai, type Person, type Permission, type Kind } from './api'
import { useSubmit } from './forms'
import { ErrorText } from './ui'

type After = () => Promise<void>
export function Login({ demo, success }: { demo: boolean; success: After }) {
  const [visible, toggle] = useState(false)
  const [account, setAccount] = useState('')
  const [password, setPassword] = useState('')
  const { submit, busy, error } = useSubmit(async () => {
    await api('/login', { username: account, password })
    await success()
  })
  return (
    <main className="sign-in">
      <div className="login-shell">
        <section className="brand-area">
          <div className="logo">
            <img src="/mark.svg" alt="" />
            物资通
          </div>
          <h1>采购与领用管理</h1>
          <p>提交物资申请，随时查看审批进度</p>
          <div className="brand-drawing" aria-hidden="true">
            <span className="orbit" />
            <span className="orbit small-orbit" />
            <img src="/cart.webp" alt="" />
            <span className="float-icon">
              <PackageCheck />
            </span>
          </div>
        </section>
        <section className="sign-form">
          <h2>欢迎登录</h2>
          <p className="muted">请使用管理员分配的个人账号</p>
          <form className="stack" onSubmit={submit}>
            <label>
              账号
              <span className="with-icon">
                <UserRound />
                <input
                  name="username"
                  required
                  autoComplete="username"
                  autoCapitalize="none"
                  placeholder="请输入账号"
                  value={account}
                  onChange={(e) => setAccount(e.target.value)}
                />
              </span>
            </label>
            <label>
              密码
              <span className="with-icon">
                <LockKeyhole />
                <input
                  name="password"
                  required
                  type={visible ? 'text' : 'password'}
                  autoComplete="current-password"
                  placeholder="请输入密码"
                  value={password}
                  onChange={(e) => setPassword(e.target.value)}
                />
                <button
                  type="button"
                  aria-label={visible ? '隐藏密码' : '显示密码'}
                  onClick={() => toggle(!visible)}
                >
                  {visible ? <EyeOff /> : <Eye />}
                </button>
              </span>
            </label>
            <ErrorText error={error} />
            <button className="btn primary large" disabled={busy}>
              {busy ? '登录中…' : '登录'}
              <ArrowRight />
            </button>
          </form>
          {demo ? (
            <div className="demo-roles">
              <p>本机演示 · 选择角色填入账号和密码</p>
              <div>
                {Object.entries({
                  staff: '员工',
                  buyer: '采购管理员',
                  keeper: '领用管理员',
                  admin: '总管理员',
                }).map(([id, label]) => (
                  <button
                    key={id}
                    aria-pressed={account === id}
                    onClick={() => {
                      setAccount(id)
                      setPassword('Demo2026pass')
                    }}
                  >
                    {label}
                  </button>
                ))}
              </div>
            </div>
          ) : (
            <p className="small muted help">忘记密码？请联系总管理员重置</p>
          )}
        </section>
      </div>
    </main>
  )
}

export function PasswordForm({ success, initial = false }: { success: After; initial?: boolean }) {
  const { submit, error, busy } = useSubmit(async (f) => {
    if (f.get('password') !== f.get('confirm')) throw Error('两次输入的新密码不一致')
    await api('/password', { current: f.get('current'), password: f.get('password') })
    await success()
  })
  return (
    <form onSubmit={submit} className="modal-body stack">
      {initial && <p className="muted">首次登录或重置密码后，请先设置个人密码。</p>}
      <label>
        原密码
        <input name="current" required type="password" autoComplete="current-password" />
      </label>
      <label>
        新密码
        <input
          name="password"
          required
          type="password"
          minLength={10}
          maxLength={128}
          placeholder="至少 10 位"
          autoComplete="new-password"
        />
      </label>
      <label>
        确认新密码
        <input name="confirm" required type="password" autoComplete="new-password" />
      </label>
      <ErrorText error={error} />
      <button className="btn primary" disabled={busy}>
        保存新密码
      </button>
    </form>
  )
}

export function AccountForm({
  item,
  viewer,
  success,
}: {
  item?: Person
  viewer: Person
  success: After
}) {
  const [roles, setRoles] = useState<Permission[]>(item?.permissions || ['purchase', 'pickup'])
  const [enabled, setEnabled] = useState(item?.enabled || !item?.username)
  const self = item?.id === viewer.id
  const { submit, busy, error } = useSubmit(async (f) => {
    await api('/admin/people' + (item ? '/' + item.id : ''), {
      username: f.get('username'),
      name: f.get('name'),
      department: f.get('department'),
      phone: f.get('phone'),
      enabled,
      permissions: roles,
      password: f.get('password') || undefined,
    })
    await success()
  })
  const checkbox = (p: Permission) => (
    <label key={p}>
      <input
        type="checkbox"
        checked={roles.includes(p)}
        disabled={p === 'root' ? self : roles.includes('root')}
        onChange={(e) =>
          setRoles(
            e.target.checked ? (p === 'root' ? ['root'] : [...roles, p]) : roles.filter((r) => r !== p),
          )
        }
      />
      {permissions[p]}
    </label>
  )
  return (
    <form className="form-content" onSubmit={submit}>
      <div className="modal-body stack">
        <div className="field-grid">
          <label>
            登录账号
            <input
              required
              defaultValue={item?.username || ''}
              name="username"
              readOnly={!!item?.username}
              autoComplete="off"
              pattern="[a-zA-Z0-9][a-zA-Z0-9._\-]{2,39}"
              title="3 至 40 位，字母或数字开头，可含点、下划线和短横线"
              placeholder="如 lin.yu"
            />
          </label>
          <label>
            姓名
            <input name="name" required maxLength={32} defaultValue={item?.name} />
          </label>
          <label>
            部门
            <input name="department" required maxLength={50} defaultValue={item?.department} />
          </label>
          <label>
            手机号（选填）
            <input
              type="tel"
              name="phone"
              defaultValue={item?.phone}
              pattern="1[3-9][0-9]{9}"
              maxLength={11}
            />
          </label>
        </div>
        {!self && (
          <label>
            {item?.username ? '重置密码（留空保持原密码）' : '初始密码'}
            <input
              autoComplete="new-password"
              type="password"
              name="password"
              minLength={10}
              maxLength={128}
              required={!item?.username}
              placeholder="至少 10 位，下次登录时需修改"
            />
          </label>
        )}
        <fieldset className="checks">
          <legend>
            业务权限 <small>可多选</small>
          </legend>
          <div>
            {checkbox('purchase')}
            {checkbox('pickup')}
          </div>
          <div>
            {checkbox('approvePurchase')}
            {checkbox('approvePickup')}
          </div>
          <div>
            {checkbox('root')}
            <label>
              <input
                type="checkbox"
                disabled={self}
                checked={enabled}
                onChange={(e) => setEnabled(e.target.checked)}
              />
              启用账号
            </label>
          </div>
        </fieldset>
        <p className="muted small">
          审批权限包含对应业务的查询和导入导出。总管理员拥有全部权限，可管理账号与系统备份。
          {item && !self ? '保存后，该用户需重新登录。' : ''}
        </p>
        <ErrorText error={error} />
      </div>
      <footer className="buttons">
        <button className="btn primary" disabled={busy}>
          {item ? '保存修改' : '创建账号'}
        </button>
      </footer>
    </form>
  )
}

export function ImportForm({ user, success }: { user: Person; success: (msg: string) => void }) {
  const [kind, setKind] = useState<Kind>(scope(user)[0])
  const [preview, setPreview] = useState<{ records: number; items: number; csv: string }>()
  const { submit, busy, error } = useSubmit(async (f) => {
    const file = f.get('file') as File
    if (file.size > 1000000) throw Error('文件不能超过 1 MB')
    const csv = preview?.csv || (await file.text())
    if (csv.includes('�')) throw Error('请另存为 CSV UTF-8 格式后再导入')
    const result = await api<{ records: number; items: number }>('/admin/import/' + kind, {
      csv,
      confirm: !!preview,
    })
    if (!preview) setPreview({ ...result, csv })
    else success('已导入 ' + result.records + ' 笔申请，等待其他管理员审批')
  })
  return (
    <form onSubmit={submit} className="modal-body stack">
      <label>
        导入业务
        <select
          name="kind"
          value={kind}
          disabled={busy}
          onChange={(e) => {
            setPreview(undefined)
            setKind(e.target.value as Kind)
          }}
        >
          {scope(user).map((k) => (
            <option key={k} value={k}>
              {kinds[k]}
            </option>
          ))}
        </select>
      </label>
      <a className="btn" href={'/api/admin/template/' + kind} download>
        <Download />
        下载{kinds[kind]}模板
      </a>
      <p className="small muted">
        按模板列名填写 UTF-8 CSV。类型填“{kinds[kind]}
        ”，分期可填“一期、三期”。同一单号的多行物资会合并成一单，每批最多 1000 行。
      </p>
      <label>
        选择文件
        <input
          type="file"
          disabled={busy}
          name="file"
          accept=".csv,text/csv"
          required
          onChange={() => setPreview(undefined)}
        />
      </label>
      {preview && (
        <p className="notice">
          校验通过，共 {preview.records} 笔申请、{preview.items}{' '}
          项物资。导入后统一待审批，不沿用文件中的审批状态。
        </p>
      )}
      <ErrorText error={error} />
      <button disabled={busy} className="btn primary">
        <FileUp />
        {preview ? '确认导入' : '校验文件'}
      </button>
    </form>
  )
}
type Info = {
  version: string
  schema: number
  backupError: string
  backups: { name: string; created: string; size: number }[]
}
export function SystemPanel() {
  const [info, setInfo] = useState<Info>()
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState('')
  const load = async (create = false) => {
    setBusy(true)
    setError('')
    try {
      if (create) await api('/admin/backups', {})
      setInfo(await api<Info>('/admin/system'))
    } catch (err) {
      setError((err as Error).message)
    } finally {
      setBusy(false)
    }
  }
  useEffect(() => {
    void load()
  }, [])
  return (
    <div className="maintenance">
      <section className="panel stack">
        <div className="between">
          <h2>
            <DatabaseBackup />
            数据备份
          </h2>
          <button className="btn primary" disabled={busy} onClick={() => load(true)}>
            {busy ? '请稍候…' : '立即备份'}
          </button>
        </div>
        <p className="muted">
          每天自动备份，保留最近 14 份自动快照。备份包含全部单据和账号，请下载到独立的安全存储。
        </p>
        <ErrorText error={error || info?.backupError || ''} />
        <ul className="backups">
          {info?.backups.map((b) => (
            <li key={b.name} className="between">
              <div>
                {b.name.includes('-auto-')
                  ? '自动备份'
                  : b.name.includes('-upgrade-')
                    ? '升级前备份'
                    : b.name.includes('-restore-')
                      ? '恢复前备份'
                      : '手动备份'}
                <small>
                  {shanghai(b.created)} · {Math.ceil(b.size / 1024)} KB
                </small>
              </div>
              <a className="btn" href={'/api/admin/backups/' + b.name} download>
                <HardDriveDownload />
                下载
              </a>
            </li>
          ))}
        </ul>
        {info && !info.backups.length && <p>尚无备份</p>}
      </section>
      <section className="panel stack">
        <h2>
          <ShieldCheck />
          系统升级与恢复
        </h2>
        {info && (
          <p>
            物资通 v{info.version}　数据库版本 {info.schema}
          </p>
        )}
        <p className="muted">
          升级和恢复需在服务器停服后执行。先下载备份并保留原程序，确认新版本指向原数据目录。
        </p>
        <h3>升级系统</h3>
        <p>解压新版程序，安装依赖，配置原 DATA_DIR 后执行下方命令。升级前自动备份。</p>
        <code>npm run upgrade</code>
        <h3>恢复备份</h3>
        <p>先校验备份文件。恢复会替换当前数据，请核对备份时间。详细步骤见交付包 README。</p>
        <code>npm run verify -- 备份文件路径</code>
      </section>
    </div>
  )
}
