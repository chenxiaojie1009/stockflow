import { addEvent, addRecord, atomic } from './db.js'
import { insertUser, passwordHash } from './accounts.js'
export const demoPassword = 'Demo2026pass'
export async function seed(db) {
  if (db.prepare("SELECT id FROM people WHERE username='staff'").get()) return
  const profiles = [
    ['staff', '陈晨', '行政部', ['purchase', 'pickup']],
    ['buyer', '刘明', '采购部', ['purchase', 'approvePurchase']],
    ['keeper', '李倩', '仓储部', ['pickup', 'approvePickup']],
  ]
  const hashes = await Promise.all(profiles.map(() => passwordHash(demoPassword)))
  atomic(db, () => {
    const users = profiles.map(([username, name, department, permissions], i) => {
      const u = { username, name, department, permissions, enabled: true, phone: '1380000000' + i }
      return { ...u, id: insertUser(db, u, hashes[i], false) }
    })
    createExample(db, ...users)
  })
}
function createExample(db, user, buyer, keeper) {
  const ago = (minutes) => new Date(Date.now() - minutes * 60000).toISOString()
  const entries = [
    [12, 'purchase', 'A4 复印纸', '80g，500 张/包', 10, '包', '日常办公文档打印', 'pending'],
    [104, 'pickup', '无线鼠标', '静音，黑色', 2, '个', '会议室电脑使用', 'done'],
    [1451, 'purchase', '便携式标签打印机', '蓝牙款', 1, '台', '固定资产标签制作', 'approved'],
    [1712, 'pickup', '黑色中性笔', '0.5 mm', 3, '盒', '培训会场使用', 'done'],
    [2762, 'purchase', '文件收纳盒', 'A4，蓝色', 20, '个', '整理合同资料', 'done'],
    [3806, 'pickup', '透明封箱胶带', '宽 48 mm', 4, '卷', '外发样品包装', 'done'],
    [5563, 'purchase', '插线板', '六位，3 米', 5, '个', '新员工工位配置', 'done'],
    [8405, 'pickup', '便利贴', '75 × 75 mm', 3, '本', '项目研讨使用', 'done'],
    [10418, 'purchase', '文件夹', 'A4 双夹', 8, '个', '资料归档', 'done'],
    [13018, 'pickup', '订书机', '12 号', 1, '个', '日常办公', 'done'],
    [15540, 'purchase', '长尾夹', '25 mm', 2, '盒', '材料装订', 'done'],
  ]
  for (const [minutes, kind, name, spec, qty, unit, purpose, status] of entries.reverse()) {
    const id = addRecord(
      db,
      user,
      {
        kind,
        phases: minutes % 2 ? ['一期', '三期'] : minutes % 3 ? ['二期'] : ['一期'],
        items: [{ name, spec, qty, unit }],
        purpose,
        warehouse: kind === 'pickup' ? '办公用品仓' : null,
        requestKey: 'example' + minutes,
      },
      ago(minutes),
    )
    const reviewer = kind === 'purchase' ? buyer : keeper
    if (status !== 'pending') addEvent(db, id, 'approved', '同意申请', reviewer, ago(minutes - 30))
    if (status === 'done') addEvent(db, id, 'done', '', reviewer, ago(minutes - 47))
  }
}
