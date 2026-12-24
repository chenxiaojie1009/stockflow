import { createPublicKey, generateKeyPairSync, sign } from 'node:crypto'
import { existsSync, readdirSync, readFileSync, writeFileSync } from 'node:fs'
import { gzipSync } from 'node:zlib'

const secret = process.env.STOCKFLOW_SIGNING_KEY || '.release-private.pem'
const pub = 'release-public.pem'
if (!existsSync(secret) && !existsSync(pub)) {
  const { privateKey } = generateKeyPairSync('ed25519')
  writeFileSync(secret, privateKey.export({ type: 'pkcs8', format: 'pem' }), { flag: 'wx', mode: 0o600 })
  console.log('请单独保管签名私钥，不要随程序分发。')
}
const key = readFileSync(secret)
const pem = createPublicKey(key).export({ type: 'spki', format: 'pem' })
if (!existsSync(pub)) writeFileSync(pub, pem, { flag: 'wx' })
if (pem.trim() !== readFileSync(pub, 'utf8').trim()) throw Error('签名私钥与部署公钥不匹配')
const pkg = JSON.parse(readFileSync('package.json'))
const files = {}
function collect(path) {
  for (const entry of readdirSync(path, { withFileTypes: true })) {
    const name = path + '/' + entry.name
    if (entry.isDirectory()) collect(name)
    else if (entry.isFile() && name !== 'server/pack.js') files[name] = readFileSync(name, 'base64')
  }
}
collect('dist')
collect('server')
files['package.json'] = readFileSync('package.json', 'base64')
const payload = gzipSync(JSON.stringify({ files }))
const file = 'StockFlow-' + pkg.version + '.wzt'
writeFileSync(file, Buffer.concat([sign(null, payload, key), payload]))
console.log(file)
