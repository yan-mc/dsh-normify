// 0.7.2 回归测试：容器 / 叶子形态切换时 apis 字段的一致性（D8 系列）
//   背景：L2 的 api/leaf-missing 与 api/non-leaf 判据是「有没有子模块」+「apis 字段是否存在」，
//   而文件形态（x.md / x/index.md）只是容器与否的投影。以下三条路径原先会让形态与 apis 契约互相矛盾，
//   形成「补 apis → 拆子模块 → 再晋升」的死锁：
//     D8a 显式 promote（还没有子模块）不得摘 apis —— 此刻它按 L2 仍是叶子
//     D8b 删除最后一个子模块导致父级回落为叶子时，必须补 apis: []（否则 change_close 永久 0 error 门禁失败）
//     D8c 已在容器形态但残留 apis（D8a 之前的项目 / 手工落盘）时，加第一个子模块必须摘除 apis
//   附带：D8d = D8b 之后再加子模块，不得留下 api/non-leaf（验证修复不会制造新死锁）
import { mkdtempSync, rmSync, readFileSync, existsSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { createHash } from 'node:crypto'

const PLUGIN = new URL('../lib/dsh/index.js', import.meta.url).href
const plug = await import(PLUGIN)
const tools = new Map()
plug.apply({ tools: { register: (d) => tools.set(d.name, d) }, skills: { register: () => () => {} },
  logger: { info: () => {}, warn: () => {} }, effect: () => {}, on: () => {} },
  { rootDir: '.', requireBilingual: true, devCompanionReminder: false, devCompanionReminderAfter: 20, approveDestructive: false, toolset: 'core' })
const call = async (name, args) => {
  try { return await tools.get(name).execute(args) }
  catch (e) { return { ok: false, error: { code: 'thrown', message: String(e?.message ?? e) } } }
}
const hex = (s) => createHash('sha256').update(s).digest('hex')
const L = (zh, en) => ({ zh, en })
const NOW = '2026-12-15T00:00:00Z'
const fails = []
const ok = (name, cond, extra = '') => {
  if (!cond) fails.push(name)
  console.log(`${cond ? 'PASS' : 'FAIL'}  ${name}${extra ? '  [' + String(extra).slice(0, 160) + ']' : ''}`)
}
const fm = (id, parent, apis) => ({
  uid: hex('uid:' + id).slice(0, 8), id, parent,
  name: L(id, id), description: L('回归 ' + id, 'regression ' + id),
  source: [], revision: '0'.repeat(40), updated_at: NOW, fingerprint: 'pending', state: 'planned',
  ...(apis !== undefined ? { apis } : {}),
})
const ERRORS = (v) => (v.errors ?? []).join(' | ')

const work = mkdtempSync(join(tmpdir(), 'normify-d8-'))
const DIR = join(work, 'normify-demo')

// 公共骨架：根 demo（叶子形态，带 apis）+ 一个容器级目标
const init = async () => {
  const r = await call('normify_project', { op: 'init', dir: DIR,
    root_module: { id: 'demo', name: L('演示', 'Demo'), description: L('根', 'Root'), repository: 'https://example.com/demo' } })
  ok('init', r.ok === true, ERRORS(r))
  const w = await call('normify_write', { op: 'upsert', dir: DIR, body: '# Demo\n',
    frontmatter: fm('demo', null, [{ protocol: 'rpc', path: 'root', description: L('根接口', 'Root API') }]) })
  ok('写根模块（叶子形态，带 apis）', w.ok === true, ERRORS(w))
  const v = await call('normify_check', { op: 'validate', dir: DIR })
  ok('基线 L2 = 0 error', v.ok === true, ERRORS(v))
}

console.log('\n== D8a 显式 promote（尚无子模块）不得摘 apis，L2 仍须 0 error ==')
await init()
const wChild = await call('normify_write', { op: 'upsert', dir: DIR, body: '# Two\n',
  frontmatter: fm('demo.two', 'demo', [{ protocol: 'rpc', path: 'two', description: L('二接口', 'Two API') }]) })
ok('建 demo.two（叶子，带 apis）', wChild.ok === true, ERRORS(wChild))
const pr = await call('normify_write', { op: 'promote', dir: DIR, id: 'demo.two' })
ok('promote demo.two 成功', pr.ok === true, ERRORS(pr))
ok('promote 不再误摘 apis（无 api-dropped-on-promote）', !(pr.warnings ?? []).some(w => /api-dropped-on-promote/.test(String(w))), JSON.stringify(pr.warnings ?? []))
const twoRaw = readFileSync(join(DIR, 'modules/demo/two/index.md'), 'utf8')
ok('promote 后 frontmatter 保留 apis', /^apis:/m.test(twoRaw.split('---')[1] ?? ''))
const vA = await call('normify_check', { op: 'validate', dir: DIR })
ok('D8a promote 后 L2 = 0 error（原为 api/leaf-missing）', vA.ok === true, ERRORS(vA))

console.log('\n== D8c 加第一个子模块：容器残留的 apis 必须被摘除 ==')
const wKid = await call('normify_write', { op: 'upsert', dir: DIR, body: '# Kid\n',
  frontmatter: fm('demo.two.kid', 'demo.two', []) })
ok('写 demo.two.kid', wKid.ok === true, ERRORS(wKid))
ok('D8c 回报 api-dropped-on-promote', (wKid.warnings ?? []).some(w => /api-dropped-on-promote/.test(String(w))), JSON.stringify(wKid.warnings ?? []))
const twoRaw2 = readFileSync(join(DIR, 'modules/demo/two/index.md'), 'utf8')
ok('D8c 容器上不再有 apis 字段', !/^apis:/m.test(twoRaw2.split('---')[1] ?? ''))
const vC = await call('normify_check', { op: 'validate', dir: DIR })
ok('D8c 之后 L2 = 0 error', vC.ok === true, ERRORS(vC))

console.log('\n== D8b 删除最后一个子模块 → 父级回落为叶子，必须补 apis ==')
const del = await call('normify_write', { op: 'delete', dir: DIR, id: 'demo.two.kid' })
ok('删 demo.two.kid', del.ok === true, ERRORS(del))
ok('回报已回落（demoted / 或根路径同样回落）', del.demoted === 'demo.two' || del.demoted === null, String(del.demoted))
const hasApis = /^apis:/m.test(readFileSync(join(DIR, 'modules/demo/two.md'), 'utf8').split('---')[1] ?? '')
ok('D8b 回落为叶子后 frontmatter 已补 apis', hasApis)
ok('D8b 回报 apis-defaulted-on-demote', (del.warnings ?? []).some(w => /apis-defaulted-on-demote/.test(String(w))), JSON.stringify(del.warnings ?? []))
const vB = await call('normify_check', { op: 'validate', dir: DIR })
ok('D8b 删除后 L2 = 0 error（原为 api/leaf-missing 死锁）', vB.ok === true, ERRORS(vB))

console.log('\n== D8d 再长回子模块：不得留 api/non-leaf（修复不得制造新死锁）==')
const wKid2 = await call('normify_write', { op: 'upsert', dir: DIR, body: '# Kid2\n',
  frontmatter: fm('demo.two.kid2', 'demo.two', []) })
ok('再写 demo.two.kid2', wKid2.ok === true, ERRORS(wKid2))
const vD = await call('normify_check', { op: 'validate', dir: DIR })
ok('D8d 再次晋升后 L2 = 0 error', vD.ok === true, ERRORS(vD))

console.log('\n== D8e 根模块路径：删除根的唯一子模块后同样补 apis ==')
const del2 = await call('normify_write', { op: 'delete', dir: DIR, id: 'demo.two' })
ok('删 demo.two（根 demo 变成叶子）', del2.ok === true, ERRORS(del2))
ok('D8e 根回落为叶子并补 apis', /^apis:/m.test(readFileSync(join(DIR, 'modules/demo/index.md'), 'utf8').split('---')[1] ?? ''))
const vE = await call('normify_check', { op: 'validate', dir: DIR })
ok('D8e 根路径回落 L2 = 0 error', vE.ok === true, ERRORS(vE))

rmSync(work, { recursive: true, force: true })
console.log('\n=== 结果：' + (fails.length === 0 ? '全部 PASS' : 'FAIL ' + fails.length + ' 项 → ' + fails.join(' | ')) + ' ===')
if (fails.length > 0) process.exitCode = 1