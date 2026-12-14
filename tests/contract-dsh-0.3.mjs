// 0.7.2 回归测试（契约档）：Cordis / dsh-tools 0.3.0-rc.2 硬契约
//   E1 apply() 必须返回 undefined/函数/null —— 返回普通对象会让 cordis 抛 TypeError: Invalid effect
//   E2 inject 只能声明硬依赖：skills 属可选（无 `skill` 行的组合里不存在），必须走 ctx.get('skills')
//   E3 三种工具面（core / full / core+legacy）都能注册，且每个定义都有 output{schema,render}
//   E4 工具返回值必须是 canonical value（不得是 0.3.0-rc.2 已废弃的 {value, content} 双层包装）
//   E5 output.schema 必须能校验真实返回值（含错误路径）
// 这档不依赖 DSH 安装：用本仓 lib 直接跑，缺 cordis 时静默跳过 E1/E2 的运行时部分。
import { mkdtempSync, rmSync, readFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { createHash } from 'node:crypto'

const LIB = new URL('../lib/', import.meta.url)
const plug = await import(new URL('../lib/dsh/index.js', import.meta.url).href)
const { registerTools } = await import(new URL('../lib/dsh/tools.js', import.meta.url).href)

const fails = []
const ok = (name, cond, extra = '') => {
  if (!cond) fails.push(name)
  console.log(`${cond ? 'PASS' : 'FAIL'}  ${name}${extra ? '  [' + String(extra).slice(0, 160) + ']' : ''}`)
}
const hex = (s) => createHash('sha256').update(s).digest('hex')
const L = (zh, en) => ({ zh, en })
const NOW = '2026-12-15T00:00:00Z'

// ── E1 apply() 返回值 ──
console.log('\n== E1 apply() 返回类型（返回普通对象 = cordis TypeError: Invalid effect）==')
const fakeCtx = () => ({ tools: { register: () => () => {} }, skills: { register: () => () => {} },
  logger: { info: () => {}, warn: () => {} }, effect: () => () => {}, on: () => () => {} })
const CFG = { rootDir: '.', requireBilingual: true, devCompanionReminder: false, devCompanionReminderAfter: 8, approveDestructive: true, toolset: 'core', legacyTools: false }
for (const withOpts of [false, true]) {
  let ret, threw = null
  try { ret = plug.apply(fakeCtx(), withOpts ? { ...CFG, devCompanionReminder: true } : CFG) } catch (e) { threw = e }
  ok(`E1 apply 不抛错（opts=${withOpts}）`, threw === null, threw?.message ?? '')
  ok(`E1 apply 返回 undefined（opts=${withOpts}）`, ret === undefined, `typeof=${typeof ret}`)
}

// ── E2 inject 声明 ──
console.log('\n== E2 inject 只声明硬依赖 ==')
ok('E2 inject 含 tools', Array.isArray(plug.inject) && plug.inject.includes('tools'), JSON.stringify(plug.inject))
ok('E2 inject 不含 skills（可选服务，缺了会整条 fiber 永久 PENDING）',
  Array.isArray(plug.inject) && !plug.inject.includes('skills'), JSON.stringify(plug.inject))
ok('E2 inject 不含其它可选服务', Array.isArray(plug.inject) && plug.inject.every(n => n === 'tools'), JSON.stringify(plug.inject))
const indexSrc = readFileSync(new URL('../lib/dsh/index.js', import.meta.url), 'utf8')
ok('E2 用 ctx.get 可选获取 skills（而非 ctx.skills 属性访问）', /get\.call\(ctx,\s*['"]skills['"]\)|ctx\.get\(['"]skills['"]\)/.test(indexSrc))
// 去掉注释后再查真实代码里的 ctx.skills 属性访问（注释里出现这个词是允许的）
const codeOnly = indexSrc.replace(/\/\*[\s\S]*?\*\//g, '').replace(/^\s*\/\/.*$/gm, '')
ok('E2 真实代码不直接读 ctx.skills 属性（?. 挡不住属性访问抛错）',
  !/\bctx\.skills\b/.test(codeOnly) && !/ContextWithSkills\)\.skills/.test(codeOnly),
  (codeOnly.match(/\bctx\.skills\b/g) ?? []).join(','))

// ── E3/E4/E5 工具面与返回契约 ──
console.log('\n== E3 三种工具面都能注册 ==')
const surfaces = new Map()
for (const [label, cfg] of [['core', { toolset: 'core', legacyTools: false }], ['full', { toolset: 'full', legacyTools: false }], ['core+legacy', { toolset: 'core', legacyTools: true }]]) {
  const list = []
  registerTools({ tools: { register: (d) => { list.push(d); return () => {} } } },
    { rootDir: '.', requireBilingual: true, version: '0.7.2', ...cfg })
  surfaces.set(label, list)
  const expect = label === 'core' ? 7 : label === 'full' ? 31 : 35
  ok(`E3 ${label} 注册 ${expect} 个`, list.length === expect, `实际 ${list.length}`)
  const noOutput = list.filter(d => d.output === undefined || typeof d.output.render !== 'function')
  ok(`E3 ${label} 每个定义都有 output{render}`, noOutput.length === 0, noOutput.map(d => d.name).join(','))
  const dupes = list.map(d => d.name).filter((n, i, a) => a.indexOf(n) !== i)
  ok(`E3 ${label} 无重名`, dupes.length === 0, dupes.join(','))
  const reserved = list.filter(d => d.name === 'run_code')
  ok(`E3 ${label} 未占用保留名 run_code`, reserved.length === 0)
}

console.log('\n== E4/E5 真实返回值（core 面）==')
const core = surfaces.get('core')
const N = new Map(core.map(d => [d.name, d]))
const work = mkdtempSync(join(tmpdir(), 'normify-e-'))
const DIR = join(work, 'normify-demo')
const call = async (name, args) => {
  const def = N.get(name)
  if (def === undefined) throw new Error('未注册: ' + name)
  return def.execute(args, { arguments: args })
}
const fm = (id, parent, apis) => ({
  uid: hex('uid:' + id).slice(0, 8), id, parent,
  name: L(id, id), description: L('契约 ' + id, 'contract ' + id),
  source: [], revision: '0'.repeat(40), updated_at: NOW, fingerprint: 'pending', state: 'planned',
  ...(apis !== undefined ? { apis } : {}),
})
// 极简 JSON Schema 校验（与 dsh-tools 受支持子集同口径：type/properties/required/additionalProperties/items/enum/const）
const validate = (schema, value, path = '') => {
  const out = []
  if (schema === undefined) return out
  if (schema.type === 'object') {
    if (value === null || typeof value !== 'object' || Array.isArray(value)) { out.push(`${path} must be object`); return out }
    const props = schema.properties ?? {}
    for (const k of schema.required ?? []) if (!(k in value)) out.push(`${path}.${k} is required`)
    for (const [k, s] of Object.entries(props)) if (k in value) out.push(...validate(s, value[k], path + '.' + k))
    if (schema.additionalProperties === false) for (const k of Object.keys(value)) if (!(k in props)) out.push(`${path}.${k} undeclared`)
  } else if (schema.type === 'array') {
    if (!Array.isArray(value)) { out.push(`${path} must be array`); return out }
    if (schema.items !== undefined) value.forEach((v, i) => out.push(...validate(schema.items, v, `${path}[${i}]`)))
  } else if (schema.type === 'string' && typeof value !== 'string') out.push(`${path} must be string`)
  else if (schema.type === 'number' && typeof value !== 'number') out.push(`${path} must be number`)
  else if (schema.type === 'boolean' && typeof value !== 'boolean') out.push(`${path} must be boolean`)
  if (schema.enum !== undefined && !schema.enum.includes(value)) out.push(`${path} must be one of ${JSON.stringify(schema.enum)}`)
  return out
}
const seen = []
const check = async (label, name, args) => {
  let v
  try { v = await call(name, args) } catch (e) { fails.push(`${label} 抛出`); console.log(`FAIL  ${label} 抛出  [${e.message.slice(0, 100)}]`); return null }
  const def = N.get(name)
  // E4：不得是 {value, content} 双层包装
  const keys = v !== null && typeof v === 'object' ? Object.keys(v).sort() : []
  const wrapped = keys.length === 2 && keys[0] === 'content' && keys[1] === 'value'
  ok(`E4 ${label} 非 {value,content} 包装`, !wrapped, keys.join(','))
  // E5：output.schema 校验
  const det = JSON.parse(JSON.stringify(v))
  const viol = validate(def.output.schema, det, 'value')
  ok(`E5 ${label} 通过 output.schema`, viol.length === 0, viol.join('; '))
  // render 不得抛
  let rOk = true
  try { def.output.render(args, det) } catch { rOk = false }
  ok(`E5 ${label} render 不抛`, rOk)
  if (def.output.presentationMeta !== undefined) {
    let mOk = true
    try { def.output.presentationMeta(args, det) } catch { mOk = false }
    ok(`E5 ${label} presentationMeta 不抛`, mOk)
  }
  seen.push(name)
  return v
}
try {
  await check('project{init}', 'normify_project', { op: 'init', dir: DIR, root_module: { id: 'demo', name: L('演示', 'Demo'), description: L('根', 'Root'), repository: 'https://example.com/demo' } })
  await check('project{status}', 'normify_project', { op: 'status', dir: DIR })
  await check('write{upsert 根}', 'normify_write', { op: 'upsert', dir: DIR, body: '# Demo\n', frontmatter: fm('demo', null, []) })
  await check('write{upsert 容器}', 'normify_write', { op: 'upsert', dir: DIR, body: '# Core\n', frontmatter: fm('demo.core', 'demo') })
  await check('write{upsert 叶子}', 'normify_write', { op: 'upsert', dir: DIR, body: '# Leaf\n', frontmatter: fm('demo.core.leaf', 'demo.core', [{ protocol: 'rpc', path: 'leaf', description: L('叶接口', 'Leaf API') }]) })
  await check('write{layout_upsert}', 'normify_write', { op: 'layout_upsert', dir: DIR, id: 'demo.core', order: ['demo.core.leaf'] })
  await check('read{get}', 'normify_read', { op: 'get', dir: DIR, id: 'demo.core' })
  await check('read{list}', 'normify_read', { op: 'list', dir: DIR })
  await check('read{search}', 'normify_read', { op: 'search', dir: DIR, query: '契约' })
  await check('read{outline}', 'normify_read', { op: 'outline', dir: DIR })
  await check('read{brief}', 'normify_read', { op: 'brief', dir: DIR, task: '改 leaf' })
  await check('check{validate}', 'normify_check', { op: 'validate', dir: DIR })
  await check('build{build}', 'normify_build', { op: 'build', dir: DIR })
  await check('build{verify}', 'normify_build', { op: 'verify', dir: DIR })
  await check('render{render}', 'normify_render', { op: 'render', dir: DIR })
  await check('change{open}', 'normify_change', { op: 'open', dir: DIR, id: '2026-12-15-c', title: L('契约', 'Contract'), intent: L('验证', 'Verify'), modules: { modify: ['demo.core.leaf'] }, acceptance: ['ok'] })
  await check('change{close}', 'normify_change', { op: 'close', dir: DIR, id: '2026-12-15-c' })
  // 错误路径同样是 canonical value，必须过 schema
  await check('错误{delete 不存在}', 'normify_write', { op: 'delete', dir: DIR, id: 'demo.none' })
  await check('错误{render 越界}', 'normify_render', { op: 'render', dir: DIR, out: '../evil.html' })
  await check('错误{缺必填}', 'normify_write', { op: 'upsert', dir: DIR })
  ok('E4/E5 覆盖到全部 7 个工具', new Set(seen).size === 7, [...new Set(seen)].join(','))
} catch (e) {
  fails.push('E4/E5 未捕获异常')
  console.log('FAIL  E4/E5 未捕获异常  [' + String(e?.stack ?? e).slice(0, 300) + ']')
}

rmSync(work, { recursive: true, force: true })
console.log('\n=== 结果：' + (fails.length === 0 ? '全部 PASS' : 'FAIL ' + fails.length + ' 项 → ' + fails.join(' | ')) + ' ===')
if (fails.length > 0) process.exitCode = 1