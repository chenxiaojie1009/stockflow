import { useEffect, useState } from 'react'
import { DatabaseBackup, FolderCog, HardDriveDownload, ShieldCheck, RotateCcw, Upload } from 'lucide-react'
import { api, shanghai } from './api'
import { ErrorText, Modal } from './ui'

type Info = {
  version: string
  schema: number
  targetSchema: number
  demo: boolean
  dir: string
  backupDir: string
  backupError: string
  backups: { name: string; created: string; size: number }[]
}
type Action = {
  path: string
  body: object
  title: string
  message: string
  source?: string
}
const restoreWarning = '将用备份中的账号、权限、单据和照片替换当前数据。系统会先保存恢复前备份。完成后，请使用备份中的账号密码重新登录。'
const upgradeWarning = '系统会先校验文件并备份数据库，升级期间请暂停业务操作。成功后自动刷新网页。'
function label(name: string) {
  if (name.includes('-auto-')) return '自动备份'
  if (name.includes('-upgrade-')) return '升级前备份'
  if (name.includes('-restore-')) return '恢复前备份'
  return '手动备份'
}
function size(bytes: number) {
  return bytes >= 1048576 ? (bytes / 1048576).toFixed(1) + ' MB' : Math.ceil(bytes / 1024) + ' KB'
}

export function SystemPanel() {
  const [info, setInfo] = useState<Info>()
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState('')
  const [notice, setNotice] = useState('')
  const [action, setAction] = useState<Action>()
  const [restoreFile, setRestoreFile] = useState<File>()
  const [upgradeFile, setUpgradeFile] = useState<File>()
  const [dir, setDir] = useState('')
  const [backups, setBackups] = useState('')

  async function load() {
    const data = await api<Info>('/admin/system')
    setInfo(data)
    setDir(data.dir)
    setBackups(data.backupDir)
  }
  useEffect(() => {
    load().catch((err) => setError(err.message))
  }, [])
  function ask(next: Action) {
    setError('')
    setNotice('')
    setAction(next)
  }
  async function run(task?: Action) {
    if (busy) return
    setBusy(true)
    setError('')
    setNotice('')
    try {
      const path = task?.path || 'backups'
      const result = await api<{ result?: string }>('/admin/' + path, task?.body || {})
      setAction(undefined)
      if (path.startsWith('restore') || path.startsWith('upgrade')) {
        window.alert(path.startsWith('restore') ? '恢复成功，请重新登录。' :
          (result.result ? '系统已升级至 v' + result.result : '数据库升级完成'))
        location.reload()
        return
      }
      setNotice(path === 'directories' ? '目录已生效，已在当前备份目录保存快照。' : '备份已创建并校验。')
      await load()
    } catch (e) {
      setError((e as Error).message)
    } finally {
      setBusy(false)
    }
  }
  const pending = info && info.schema < info.targetSchema
  if (!info) return error ? <ErrorText error={error} /> : <p>正在读取系统信息…</p>
  return (
    <div className="maintenance">
      {!action && error && <ErrorText error={error} />}
      {notice && <p className="notice" role="status">{notice}</p>}
      <section className="panel stack">
        <div className="between">
          <h2><DatabaseBackup />备份与恢复</h2>
          <button className="btn primary" disabled={busy} onClick={() => run()}>
            {busy ? '处理中…' : '立即备份'}
          </button>
        </div>
        <p className="muted small">
          每天自动备份，保留最近 14 份自动快照。备份含账号、单据、审批记录和照片，请妥善保管。
        </p>
        <ErrorText error={info.backupError} />
        <ul className="backups">
          {info.backups.map((b) => (
            <li key={b.name} className="between">
              <div>{label(b.name)}<small>{shanghai(b.created)} · {size(b.size)}</small></div>
              <div className="buttons">
                <a className="btn" href={'/api/admin/backups/' + b.name} download>
                  <HardDriveDownload />下载
                </a>
                {!pending && <button className="btn" disabled={busy} onClick={() => ask({
                  title: '恢复备份', message: restoreWarning, path: 'restore',
                  source: label(b.name) + ' · ' + shanghai(b.created) + ' · ' + size(b.size) + ' ' + b.name,
                  body: { name: b.name, confirm: true },
                })}><RotateCcw />恢复</button>}
              </div>
            </li>
          ))}
        </ul>
        {!info.backups.length && <p className="muted">当前目录尚无备份</p>}
        {!pending && !info.demo && <>
          <label>从本地备份恢复
            <input type="file" accept=".sqlite" disabled={busy}
              onChange={(e) => setRestoreFile(e.target.files?.[0])} />
          </label>
          <small>仅上传可信的物资通备份（最大 128 MB）。较大文件请从服务器备份列表恢复。</small>
          <button disabled={busy || !restoreFile} className="btn" onClick={() => restoreFile && ask({
            title: '恢复本地备份', path: 'restore-file', message: restoreWarning,
            body: restoreFile, source: restoreFile.name + ' · ' + size(restoreFile.size),
          })}><Upload />上传并恢复</button>
        </>}
      </section>
      <div className="stack system-settings">
        <section className="panel stack">
          <h2><ShieldCheck />系统升级</h2>
          <p>物资通 v{info.version}　数据库版本 {info.schema}</p>
          {pending ? <>
            <p className="notice">已检测到旧数据库。升级将保留现有账号、密码和全部历史单据，完成后即可办理业务。</p>
            <button className="btn primary" disabled={busy} onClick={() => ask({
              title: '升级数据库', path: 'upgrade', body: { confirm: true },
              source: '数据库版本 ' + info.schema + ' → ' + info.targetSchema,
              message: '系统将先创建升级前备份，再升级数据结构。升级完成后自动刷新网页。',
            })}>立即升级</button>
          </> : info.demo ? <p className="muted">演示模式下不允许更改程序和目录。</p> : <>
            <label>选择新版升级包
              <input type="file" accept=".wzt" disabled={busy}
                onChange={(e) => setUpgradeFile(e.target.files?.[0])} />
            </label>
            <small>请使用已签名的更高版本 .wzt 包（最大 16 MB）。升级前自动备份。</small>
            <button className="btn primary" disabled={busy || !upgradeFile} onClick={() => upgradeFile && ask({
              path: 'upgrade-file', title: '升级系统', source: upgradeFile.name,
              body: upgradeFile, message: upgradeWarning,
            })}><Upload />上传并升级</button>
          </>}
        </section>
        {!pending && !info.demo && <section className="panel stack">
          <h2><FolderCog />存储目录</h2>
          <p className="muted small">填写服务器上有读写权限的绝对路径。更换数据目录会复制当前数据库，旧库和原有备份保留在原位置。</p>
          <label>数据目录<input value={dir} disabled={busy} onChange={(e) => setDir(e.target.value)} /></label>
          <label>备份目录<input value={backups} disabled={busy} onChange={(e) => setBackups(e.target.value)} /></label>
          <button className="btn" disabled={busy || !dir.trim() || !backups.trim() ||
            (dir === info.dir && backups === info.backupDir)}
            onClick={() => ask({ title: '切换存储目录', path: 'directories',
              body: { dir, backups, confirm: true }, source: '数据　' + dir + '\n备份　' + backups,
              message: '校验成功后立即切换。新数据目录不能已有数据库，备份列表将显示新备份目录的内容。',
            })}>保存并切换目录</button>
        </section>}
      </div>
      {action && <Modal title={action.title} onClose={() => { if (!busy) { setAction(undefined); setError('') } }}>
        <div className="modal-body stack">
          <code>{action.source}</code>
          <p>{action.message}</p>
          <ErrorText error={error} />
          <div className="buttons">
            <button className="btn" disabled={busy} onClick={() => { setAction(undefined); setError('') }}>取消</button>
            <button className="btn primary" disabled={busy} onClick={() => run(action)}>
              {busy ? '处理中，请勿关闭…' : '确认' + action.title}
            </button>
          </div>
        </div>
      </Modal>}
    </div>
  )
}
