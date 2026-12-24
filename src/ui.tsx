import { useEffect, useRef, useState, type ReactNode } from 'react'
import {
  Box,
  ChevronDown,
  ClipboardList,
  LayoutGrid,
  LogOut,
  PackageOpen,
  ShieldCheck,
  ShoppingCart,
  UserRoundPen,
  X,
} from 'lucide-react'
import { kinds, states, scope, allowed, type Kind, type Route, type Person, type Status } from './api'

export function Header({
  user: u,
  route,
  go,

  onUser,
  onLeave,
}: {
  user: Person
  route: Route
  go: (r: Route) => void

  onUser: () => void
  onLeave: () => void
}) {
  const [open, setOpen] = useState(false)
  const ref = useRef<HTMLDivElement>(null)
  useEffect(() => {
    const close = (e: PointerEvent) => {
      if (!ref.current?.contains(e.target as Node)) setOpen(false)
    }
    const escape = (e: KeyboardEvent) => {
      if (e.key === 'Escape') setOpen(false)
    }
    document.addEventListener('pointerdown', close)
    document.addEventListener('keydown', escape)
    return () => {
      document.removeEventListener('pointerdown', close)
      document.removeEventListener('keydown', escape)
    }
  }, [])

  return (
    <header>
      <div className="wrap header-in">
        <button className="logo" onClick={() => go('/')}>
          <img src="/mark.svg" alt="" />
          物资通
        </button>
        <nav aria-label="主导航">
          {(
            [
              ['/', LayoutGrid, '申请首页'],
              ['/purchases', ShoppingCart, '采购物资'],
              ['/records', ClipboardList, '我的申请'],
              ['/admin', ShieldCheck, '管理后台'],
            ] as const
          )
            .filter(([path]) => path !== '/admin' || scope(u).length)
            .map(([path, Icon, name]) => (
              <a
                key={path}
                href={path}
                aria-current={
                  (route.startsWith('/admin') ? '/admin' : route) === path ? 'page' : undefined
                }
                onClick={(e) => {
                  e.preventDefault()
                  go(path)
                }}
              >
                <Icon size={18} />
                {name}
              </a>
            ))}
        </nav>
        <div className="tools">
          <span className="role">
            {allowed(u, 'root')
              ? '总管理员'
              : scope(u).length === 2
                ? '业务管理员'
                : allowed(u, 'approvePurchase')
                  ? '采购管理员'
                  : allowed(u, 'approvePickup')
                    ? '领用管理员'
                    : u.department}
          </span>
          <div ref={ref} className="account">
            <button aria-label="个人信息" onClick={() => setOpen(!open)} aria-expanded={open}>
              <span className="avatar">{Array.from(u.name)[0]}</span>
              <strong>{u.name}</strong>
              <ChevronDown size={16} />
            </button>
            {open && u && (
              <div className="popover">
                <div>
                  <b>
                    {u.name} · {u.username}
                  </b>
                  <p>{u.department}</p>
                </div>
                <button
                  onClick={() => {
                    setOpen(false)
                    onUser()
                  }}
                >
                  <UserRoundPen size={16} />
                  修改密码
                </button>
                <button
                  onClick={() => {
                    setOpen(false)
                    onLeave()
                  }}
                >
                  <LogOut size={16} />
                  退出登录
                </button>
              </div>
            )}
          </div>
        </div>
      </div>
    </header>
  )
}

export function Modal({
  title,
  children,
  onClose,
  wide = false,
}: {
  title: string
  children: ReactNode
  onClose: () => void
  wide?: boolean
}) {
  const ref = useRef<HTMLDialogElement>(null)
  useEffect(() => {
    const dialog = ref.current!
    dialog.showModal()
    document.body.classList.add('locked')
    return () => {
      dialog.close()
      document.body.classList.remove('locked')
    }
  }, [])
  return (
    <dialog
      ref={ref}
      className={wide ? 'wide' : ''}
      aria-label={title}
      onCancel={(e) => {
        e.preventDefault()
        onClose()
      }}
    >
      <div className="modal-top">
        <h2>{title}</h2>
        <button aria-label="关闭" className="icon-btn" onClick={onClose}>
          <X size={20} />
        </button>
      </div>
      {children}
    </dialog>
  )
}
export function Type({ kind }: { kind: Kind }) {
  const Icon = kind === 'purchase' ? ShoppingCart : Box
  return (
    <span className={'kind ' + kind}>
      <Icon size={17} />
      {kinds[kind]}
    </span>
  )
}
export const Badge = ({ status }: { status: Status }) => (
  <span className={'badge ' + status}>{states[status]}</span>
)
export const ErrorText = ({ error }: { error: string }) =>
  error ? (
    <div className="error" role="alert">
      {error}
    </div>
  ) : null

export function Empty({ text, action }: { text: string; action?: ReactNode }) {
  return (
    <div className="empty">
      <PackageOpen size={36} strokeWidth={1.5} />
      <p>{text}</p>
      {action}
    </div>
  )
}
