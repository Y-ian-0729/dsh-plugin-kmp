// Run after building lib/. The pinned versions are the union of the public
// dsh-v* GitHub releases and @deepseek-ai/dsh versions from registry.npmjs.org.
import { createHash } from 'node:crypto'
import { existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs'
import { dirname, join } from 'node:path'
import { fileURLToPath } from 'node:url'
import { gzipSync, gunzipSync } from 'node:zlib'
import { zipSync, unzipSync } from 'fflate'

const root = fileURLToPath(new URL('../', import.meta.url))
const dist = join(root, 'dist')
const verify = process.argv.includes('--verify') || process.argv.includes('--check')
const json = data => Buffer.from(JSON.stringify(data, null, 2) + '\n')
const readJson = file => JSON.parse(readFileSync(join(root, file), 'utf8'))
const targets = readJson('versions.json')
const pkg = readJson('package.json')
const adapt = existsSync(join(root, 'scripts', 'targets.mjs'))
  ? (await import('./targets.mjs')).manifest
  : manifest => manifest
const protocol = '@deepseek-ai/dsh-typert-protocol'
const files = ['cordis.patch.yml', 'lib/index.js', 'lib/client.js', 'lib/THIRD_PARTY.txt', 'locale/zh.json', 'README.md', 'LICENSE']
const validHost = /^\d+\.\d+\.\d+(?:-(?:alpha|beta|rc)\.\d+)?$/
if (!Array.isArray(targets) || !targets.length || new Set(targets).size !== targets.length ||
    targets.some(version => typeof version !== 'string' || !validHost.test(version))) {
  throw new Error('versions.json 中有无效版本或重复项')
}
if (typeof adapt !== 'function') throw new Error('scripts/targets.mjs 未导出 manifest 函数')

function writeOrVerify(relative, bytes) {
  const target = join(dist, relative)
  if (!verify) {
    mkdirSync(dirname(target), { recursive: true })
    writeFileSync(target, bytes)
  }
  const actual = readFileSync(target)
  if (!bytes.equals(actual)) throw new Error('构建文件与预期不一致 ' + relative)
}

// The release whitelist contains only short ASCII paths and regular files.
// Emit npm's package/ prefix and fixed USTAR metadata without invoking npm
// once per host or running any package lifecycle scripts.
function archive(entries) {
  const blocks = []
  for (const [name, bytes] of entries) {
    const header = Buffer.alloc(512)
    function octal(value, offset, digits) {
      const field = value.toString(8).padStart(digits, '0')
      if (field.length > digits) throw new Error('tar 字段超长 ' + name)
      header.write(field, offset, 'ascii')
    }
    header.write('package/' + name, 0, 'ascii')
    octal(0o644, 100, 7)
    octal(0, 108, 7)
    octal(0, 116, 7)
    octal(bytes.length, 124, 11)
    octal(0, 136, 11)
    header.fill(32, 148, 156)
    header.write('0', 156)
    header.write('ustar\0' + '00', 257, 'ascii')
    octal(header.reduce((sum, byte) => sum + byte, 0), 148, 6)
    header[154] = 0
    blocks.push(header, bytes, Buffer.alloc((512 - bytes.length % 512) % 512))
  }
  blocks.push(Buffer.alloc(1024))
  const tar = Buffer.concat(blocks)
  const tgz = gzipSync(tar, { level: 6 })
  if (!gunzipSync(tgz).equals(tar)) throw new Error('压缩包校验失败')
  return tgz
}

function targetFiles(host) {
  const base = structuredClone(pkg)
  delete base.scripts
  delete base.devDependencies
  delete base.packageManager
  delete base.workspaces
  base.version = pkg.version + '-dsh.' + host
  base.engines = { ...base.engines, dsh: host }
  if (base.peerDependencies?.[protocol]) base.peerDependencies[protocol] = host
  base.files = files
  const result = adapt(base, host)
  if (!result?.name || result.version !== pkg.version + '-dsh.' + host || result.engines?.dsh !== host ||
      !result.dsh?.client || !result.dsh?.bundle) {
    throw new Error('请检查与 DSH ' + host + ' 配套的 package.json')
  }
  const entries = [['package.json', json(result)]]
  const overrides = []
  for (const file of files) {
    const specific = file.startsWith('lib/') && join(root, 'lib', host, file.slice(4))
    const overridden = specific && existsSync(specific)
    const data = file === 'README.md' ? guide : readFileSync(overridden ? specific : join(root, file))
    if (!data.length) throw new Error('打包文件为空 ' + file)
    if (file === 'locale/zh.json') JSON.parse(data.toString('utf8'))
    if (overridden) overrides.push(file)
    entries.push([file, data])
  }
  return { result, entries, overrides }
}

const guide = Buffer.from(readFileSync(join(root,'README.md'),'utf8')
  .replace(/!\[.*?\]\(docs\/preview\.png\)\s*\*截图.*?\*\s*/u,''))
const builds = []
for (const host of targets) {
  const { result, entries, overrides } = targetFiles(host)
  const directory = 'kmp-dsh-' + host
  const file = directory + '.tgz'
  const bytes = archive(entries)
  for (const [name, data] of entries) writeOrVerify(join(directory, name), data)
  writeOrVerify(file, bytes)
  const sha256 = createHash('sha256').update(bytes).digest('hex')
  builds.push({ host, version: result.version, directory, file, bytes: bytes.length, sha256, overrides })
}
writeOrVerify('index.json', json({ name: pkg.name, builds }))
writeOrVerify('install.ps1',readFileSync(join(root,'scripts','install.ps1')))
writeOrVerify('GUIDE.md',guide)
writeOrVerify('VALIDATION.md',Buffer.from(readFileSync(join(root,'VALIDATION.md'),'utf8')
  .replace('[versions.json](./versions.json)','index.json')
  .replace('[真实宿主回归脚本](./scripts/smoke.mjs)','源码中的 scripts/smoke.mjs')
  .replace('./README.md#开发与验证','./GUIDE.md#开发与验证')))
writeOrVerify('SHA256SUMS', Buffer.from(builds.map(b => b.sha256 + '  ' + b.file + '\n').join('')))
writeOrVerify('README.md', Buffer.from([
  '# 哪里不会点哪里 · DSH 安装包',
  '',
  '在 DSH 的「关于」中查看完整版本号，按下表选择对应版本。保留 alpha、rc 和末尾序号。',
  'Windows 桌面版请先读 [安装与使用说明](./GUIDE.md)。在解压目录运行 `powershell -File .\\install.ps1` 会自动选择匹配版本。每次只安装一份。',
  '请查阅[已验证的版本和测试范围](./VALIDATION.md)。压缩合集只含安装包和说明，开发目录还包含每个版本的展开文件。',
  '',
  '| DSH 版本 | 插件版本 | 安装包 |',
  '| --- | --- | --- |',
  ...builds.slice().reverse().map(b => '| ' + b.host + ' | ' + b.version + ' | [' + b.file + '](./' + b.file + ') |'),
  '',
  '校验清单见 [SHA256SUMS](./SHA256SUMS)，机器可读索引见 [index.json](./index.json)。',
  '',
].join('\n')))
const contents=Object.fromEntries(['README.md','GUIDE.md','VALIDATION.md','install.ps1','index.json','SHA256SUMS',...builds.map(b=>b.file)]
  .map(name=>[name,readFileSync(join(dist,name))]))
const zip=Buffer.from(zipSync(contents,{level:0,mtime:new Date(2000,0,1)}))
writeOrVerify('KMP-DSH-all.zip',zip)
const unpacked=unzipSync(zip)
for(const [name,data] of Object.entries(contents))if(!data.equals(unpacked[name]))throw Error('ZIP 校验失败 '+name)
console.log((verify ? '已校验' : '已生成并校验') + ' ' + builds.length + ' 个版本的插件包和本地目录，详见 ' + join(dist, 'README.md'))
