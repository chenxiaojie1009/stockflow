import { useCallback, useEffect, useState, useRef } from 'react'
import { createRoot } from 'react-dom/client'
import { ArrowRight, CalendarDays } from 'lucide-react'
import {
  api,
  friendlyDate,
  allowed,
  scope,
  type Details,
  type Kind,
  type Person,
  type Route,
  type Session,
} from './api'
import { Header, Modal, ErrorText, Empty } from './ui'
import { Entry, RecordDetail, Success } from './forms'
import { Login, PasswordForm, AccountForm, SystemPanel, ImportForm } from './management'
import Records from './Records'
import './style.css'

type Overlay =
  | { type: 'account'; item?: Person }
  | { type: 'password' | 'import' }
  | { type: 'entry'; kind: Kind }
  | { type: 'detail'; id: number }
  | { type: 'success'; row: Details }

function Cards({ open, user }: { user: Person; open: (kind: Kind) => void }) {
  return (
    <div className="cards">
      {(
        [
          ['purchase', '采购需求', '提交所需物资的采购申请', '发起采购', 'cart'],
          ['pickup', '物资领取', '申请领取仓库现有物资', '发起领用', 'truck'],
        ] as const
      )
        .filter(([kind]) => allowed(user, kind))
        .map(([kind, title, text, cta, img]) => (
          <button key={kind} className={'business ' + kind} onClick={() => open(kind)}>
            <div className="art" aria-hidden="true">
              <div className="shadow" />
              <img src={'/' + img + '.webp'} alt="" draggable={false} />
            </div>
            <div className="business-copy">
              <h2>{title}</h2>
              <p>{text}</p>
              <span className="cta">
                {cta}
                <ArrowRight size={18} />
              </span>
            </div>
          </button>
        ))}
    </div>
  )
}

function App() {
  const [session, setSession] = useState<Session>()
  const [route, setRoute] = useState(location.pathname as Route)
  const [overlay, setOverlay] = useState<Overlay | null>(null)
  const [version, setVersion] = useState(0)
  const [error, setError] = useState('')
  const [person, setPerson] = useState<Person>()
  const [notice, setNotice] = useState('')
  const activeId = useRef<number | undefined>(undefined)
  const reload = useCallback(async () => {
    const s = await api<Session>('/session')
    if (activeId.current !== s.user?.id) {
      setOverlay(null)
      setPerson(undefined)
      setNotice('')
      activeId.current = s.user?.id
    }
    setSession(s)
    setError('')
    setVersion((v) => v + 1)
    return s
  }, [])
  const close = () => setOverlay(null)
  const go = (path: Route, p?: Person) => {
    close()
    setPerson(p)
    setNotice('')
    if (path !== location.pathname) {
      history.pushState(null, '', path)
    }
    setRoute(path)
    window.scrollTo(0, 0)
  }
  useEffect(() => {
    const sync = () => reload().catch((e) => setError(e.message))
    void sync()
    const expired = () => {
      close()
      void sync()
    }
    const back = () => {
      go(location.pathname as Route)
      void sync()
    }
    const focus = () => {
      if (document.visibilityState === 'visible') void sync()
    }
    window.addEventListener('session-expired', expired)
    window.addEventListener('popstate', back)
    document.addEventListener('visibilitychange', focus)
    return () => {
      window.removeEventListener('session-expired', expired)
      window.removeEventListener('popstate', back)
      document.removeEventListener('visibilitychange', focus)
    }
  }, [reload])
  if (!session)
    return (
      <div className="loading">
        {error ? (
          <>
            <ErrorText error={error} />
            <button className="btn" onClick={() => location.reload()}>
              重试
            </button>
          </>
        ) : (
          '正在加载…'
        )}
      </div>
    )
  const user = session.user

  const logout = async () => {
    try {
      await api('/logout', {})
      close()
      go('/')
      await reload()
    } catch (e) {
      setError((e as Error).message)
    }
  }
  if (!user)
    return (
      <Login
        demo={session.demo}
        success={async () => {
          await reload()
        }}
      />
    )
  const admin = route.startsWith('/admin') && !!scope(user).length
  const root = allowed(user, 'root')
  const people = root && route === '/admin/people',
    system = root && route === '/admin/system'
  const home = route === '/' || (route.startsWith('/admin') && !admin)
  const purchases = route === '/purchases'
  const apply = allowed(user, 'purchase') || allowed(user, 'pickup')
  const save = async () => {
    await reload()
    close()
  }
  if (user.mustChange)
    return (
      <main className="join">
        <div className="logo">
          <img src="/mark.svg" alt="" />
          物资通
        </div>
        <div className="panel">
          <h1>修改初始密码</h1>
          <PasswordForm initial success={save} />
        </div>
        <button className="link" onClick={logout}>
          退出登录
        </button>
        <ErrorText error={error} />
      </main>
    )
  if (session.needsUpgrade) return (
    <main className="wrap content">
      <div className="title-block between">
        <h1>物资通 · 系统升级</h1>
        <button className="btn" onClick={logout}>退出登录</button>
      </div>
      {root ? <SystemPanel /> : <p className="notice">系统升级待完成，请联系总管理员登录升级。</p>}
    </main>
  )
  return (
    <>
      <Header
        user={user}
        route={home ? '/' : route}
        go={go}
        onUser={() => setOverlay({ type: 'password' })}
        onLeave={logout}
      />
      <main className="wrap content">
        <ErrorText error={error} />
        <div className="title-block between">
          <h1>{home ? '物资申请' : purchases ? '采购物资' : admin ? '管理后台' : '我的申请'}</h1>
          <span className="date">
            <CalendarDays size={17} />
            {friendlyDate()}
          </span>
        </div>
        {home &&
          (apply ? (
            <Cards user={user} open={(kind) => setOverlay({ type: 'entry', kind })} />
          ) : (
            <section className="panel no-access">
              <Empty
                text={scope(user).length ? '当前账号仅有审批权限' : '当前账号可查看采购物资和进度'}
                action={
                  scope(user).length ? (
                    <button className="btn primary" onClick={() => go('/admin')}>
                      前往审批
                    </button>
                  ) : (
                    <button className="btn primary" onClick={() => go('/purchases')}>
                      查看采购物资
                    </button>
                  )
                }
              />
            </section>
          ))}
        {admin && (
          <div className="tabs">
            <button aria-pressed={!people && !system} onClick={() => go('/admin')}>
              业务审批
            </button>
            {root && (
              <>
                <button aria-pressed={people} onClick={() => go('/admin/people')}>
                  账号权限
                </button>
                <button aria-pressed={system} onClick={() => go('/admin/system')}>
                  系统维护
                </button>
              </>
            )}
          </div>
        )}
        {notice && (
          <p className="notice" role="status">
            {notice}
          </p>
        )}
        {system ? (
          <SystemPanel />
        ) : (
          <Records
            key={route + (person?.id || '') + '-' + user.id}
            mode={home ? 'recent' : purchases ? 'purchases' : people ? 'people' : admin ? 'admin' : 'mine'}
            version={version}
            user={user}
            details={(id) => setOverlay({ type: 'detail', id })}
            all={() => go('/records')}
            person={person}
            see={(p) => go('/admin', p)}
            edit={(item) => setOverlay({ type: 'account', item })}
            onImport={() => {
              setNotice('')
              setOverlay({ type: 'import' })
            }}
          />
        )}
      </main>
      {overlay?.type === 'password' && (
        <Modal title="修改密码" onClose={close}>
          <PasswordForm success={save} />
        </Modal>
      )}
      {overlay?.type === 'account' && root && (
        <Modal title={overlay.item ? '编辑账号' : '新增账号'} wide onClose={close}>
          <AccountForm item={overlay.item} viewer={user} success={save} />
        </Modal>
      )}
      {overlay?.type === 'import' && admin && (
        <Modal title="批量导入" onClose={close}>
          <ImportForm
            user={user}
            success={(msg) => {
              setNotice(msg)
              setVersion((v) => v + 1)
              close()
            }}
          />
        </Modal>
      )}
      {overlay?.type === 'entry' && user && (
        <Modal
          title={overlay.kind === 'purchase' ? '采购需求申请' : '物资领取申请'}
          onClose={close}
          wide
        >
          <Entry
            user={user}
            kind={overlay.kind}
            onClose={close}
            complete={(row) => {
              setOverlay({ type: 'success', row })
              setVersion((v) => v + 1)
            }}
          />
        </Modal>
      )}
      {overlay?.type === 'success' && (
        <Modal title="提交成功" onClose={close}>
          <Success
            row={overlay.row}
            detail={() => setOverlay({ type: 'detail', id: overlay.row.id })}
            onClose={close}
          />
        </Modal>
      )}
      {overlay?.type === 'detail' && (
        <Modal title={purchases ? '采购物资详情' : '申请详情'} onClose={close} wide>
          <RecordDetail
            viewer={user.id}
            id={overlay.id}
            admin={admin}
            shared={purchases}
            changed={() => setVersion((v) => v + 1)}
          />
        </Modal>
      )}
    </>
  )
}
createRoot(document.getElementById('root')!).render(<App />)
