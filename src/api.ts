export type Kind = 'purchase' | 'pickup'
export type Status = 'pending' | 'approved' | 'done' | 'rejected'
export type Profile = { id: number; name: string; department: string; phone: string }
export const permissions = {
  purchase: '采购申请',
  pickup: '领用申请',
  approvePurchase: '采购审批',
  approvePickup: '领用审批',
  root: '总管理员',
}
export type Permission = keyof typeof permissions
export type Person = Profile & {
  username: string | null
  enabled: boolean
  mustChange: boolean
  permissions: Permission[]
  created: string
  count?: number
}
export type Session = { user: Person | null; demo: boolean; needsUpgrade: boolean }
export const allowed = (user: Person, p: Permission) =>
  user.permissions.includes('root') || user.permissions.includes(p)
export const scope = (user: Person) =>
  (['purchase', 'pickup'] as Kind[]).filter((k) =>
    allowed(user, k === 'purchase' ? 'approvePurchase' : 'approvePickup'),
  )
export const phases = ['一期', '二期', '三期']
export type Item = { name: string; spec: string; qty: number; unit: string }
export type History = { status: Status; actor: string; note: string; created: string }
export type Row = Profile & {
  phases: string[]
  createdBy: number
  sourceNo: string | null
  number: string
  kind: Kind
  items: Item[]
  status: Status
  created: string
  expected?: string
  warehouse?: string
  useLocation?: string
  hasTicket?: boolean | null
  ticketNo?: string
  returned?: boolean | null
  handler?: string
  purpose: string
  person: number
}
export type Details = Row & { events: History[]; photo?: string }
export type Purchase = Pick<Row, 'id' | 'number' | 'kind' | 'department' | 'phases' | 'items' |
  'purpose' | 'created' | 'expected' | 'status'> & { updated: string }
export type PurchaseDetails = Omit<Purchase, 'updated'> & {
  events: Pick<History, 'status' | 'created'>[]
  photo?: string
}
export type Page<T> = { total: number; list: T[] }
export type Route = '/' | '/purchases' | '/admin/system' | '/records' | '/admin' | '/admin/people'

export const kinds = { purchase: '采购需求', pickup: '物资领取' }
export const states = { pending: '待审批', approved: '已通过', done: '已完成', rejected: '已驳回' }
export const shanghai = (date: string | number = Date.now()) =>
  new Date(new Date(date).getTime() + 8 * 3600000).toISOString().slice(0, 16).replace('T', ' ')
export const today = () => shanghai().slice(0, 10)
export function friendlyDate() {
  const [y, m, d] = today().split('-')
  return (
    y +
    '年' +
    Number(m) +
    '月' +
    Number(d) +
    '日　星期' +
    '日一二三四五六'[new Date(today()).getUTCDay()]
  )
}
export async function api<T = unknown>(path: string, data?: object, signal?: AbortSignal): Promise<T> {
  const response = await fetch('/api' + path, {
    method: data ? 'POST' : 'GET',
    body: data instanceof File ? data : data ? JSON.stringify(data) : undefined,
    headers: data instanceof File
      ? { 'Content-Type': 'application/octet-stream', 'X-Wzt': '1', 'X-Confirm': '1' }
      : data ? { 'Content-Type': 'application/json', 'X-Wzt': '1' } : {},
    signal,
  }).catch((err) => {
    if (err.name === 'AbortError') throw err
    throw Error('网络连接失败，请重试')
  })
  if (response.status === 401 && path !== '/login') window.dispatchEvent(new Event('session-expired'))
  const body = await response.json()
  if (!response.ok) throw Error(body.message || '操作未成功，请重试')
  return body
}
export function key() {
  return Array.from(crypto.getRandomValues(new Uint8Array(18)), (n) =>
    n.toString(16).padStart(2, '0'),
  ).join('')
}
