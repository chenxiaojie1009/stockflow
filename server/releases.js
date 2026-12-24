import { createPublicKey, randomUUID, verify } from 'node:crypto'
import { existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs'
import { dirname, join } from 'node:path'
import { fileURLToPath, pathToFileURL } from 'node:url'
import { gunzipSync } from 'node:zlib'
import { bad } from './accounts.js'
import { saveConfig } from './storage.js'

export const baseDir = fileURLToPath(new URL('../', import.meta.url))
const updates = join(baseDir, 'updates')
const current = join(updates, 'active.json')
const manifest = (dir) => JSON.parse(readFileSync(join(dir, 'package.json'), 'utf8'))
const releaseNumber = (v) => {
  if (!/^\d{1,4}\.\d{1,4}\.\d{1,4}$/.test(v)) throw bad(400, '版本格式无效')
  return v.split('.').reduce((n, part) => n * 10000 + Number(part), 0)
}

export function unpack(bytes, key, previous) {
  const payload = bytes.subarray(64)
  if (bytes.length < 65 || !verify(null, payload, createPublicKey(key), bytes.subarray(0, 64)))
    throw bad(400, '升级包签名无效，请选择本系统的 .wzt 升级包')
  const { files } = JSON.parse(gunzipSync(payload, { maxOutputLength: 48 * 1024 * 1024 }))
  if (!files?.['server/app.js'] || !files['server/storage.js'] || !files['dist/index.html'] ||
      Object.keys(files).some((path) => !/^(package\.json|server\/[\w-]+\.(js|sql)|dist\/(assets\/)?[\w.-]+\.[\w]+)$/.test(path)))
    throw bad(400, '升级包文件不完整或路径不正确')
  const pkg = JSON.parse(Buffer.from(files['package.json'], 'base64'))
  if (pkg.name !== previous.name ||
      JSON.stringify(pkg.dependencies) !== JSON.stringify(previous.dependencies))
    throw bad(400, '程序或运行依赖不匹配，请使用兼容的物资通升级包')
  if (releaseNumber(pkg.version) <= releaseNumber(previous.version))
    throw bad(409, '请选择高于当前版本的升级包')
  return files
}

export async function loadRelease(dir) {
  const app = await import(pathToFileURL(join(dir, 'server/app.js')).href)
  const storage = await import(pathToFileURL(join(dir, 'server/storage.js')).href)
  return { dir, pkg: manifest(dir), createApp: app.createApp, storage }
}
export function activeDirectory() {
  if (!existsSync(current)) return baseDir
  const { folder } = JSON.parse(readFileSync(current, 'utf8'))
  if (!/^release-[a-f0-9-]{36}$/.test(folder)) throw Error('版本目录不正确')
  return join(updates, folder)
}
export async function stageRelease(bytes, previous) {
  const key = join(baseDir, 'release-public.pem')
  if (!existsSync(key)) throw bad(409, '未配置升级公钥，请先在服务器安装发行公钥')
  const files = unpack(bytes, readFileSync(key), previous.pkg)
  const folder = 'release-' + randomUUID()
  const dir = join(updates, folder)
  for (const [path, value] of Object.entries(files)) {
    const file = join(dir, path)
    mkdirSync(dirname(file), { mode: 0o700, recursive: true })
    writeFileSync(file, Buffer.from(value, 'base64'), { mode: 0o600, flag: 'wx' })
  }
  const release = await loadRelease(dir)
  if (release.storage.version < previous.storage.version) throw bad(409, '不允许回退数据库版本')
  return { release, activate: () => saveConfig(current, { folder }) }
}
