// 0.7.3 回归测试：core 面（7 原语）的提示文案不得指向未注册的旧工具名
//
// 背景：7 原语面复用旧 31 面的 execute 做领域逻辑，所以 hint / next_steps / 诊断 fix
// 里天然带着旧工具名（normify_module_upsert / normify_change_close / normify_validate …）。
// `toolset: 'core'` 时旧名字一个都没注册，模型照着文案去调会撞 UNKNOWN_TOOL。
//
// 已在 primitives.ts 的 dispatch 出口统一改写为 normify_*({ op }) 写法。本测试锁死：
//   R1 旧工具名不再出现在原语返回值里
//   R2 返回值里给出的每个 "normify_xxx" 都是**真实注册**的工具名
//   R3 前缀冲突：normify_validate 不得被拆成 normify_check({op:"check"})({op:"validate"})
//   R4 已是原语写法的文案不被二次改写
//   R5 斜杠并列写法整体改写，不留下裸词
import { mkdtempSync, rmSync, mkdirSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'

const PLUGIN = new URL('../lib/dsh/index.js', import.meta.url).href
const plug = await import(PLUGIN)

const tools = new Map()
plug.apply({ tools: { register: (d) => tools.set(d.name, d) }, skills: { register: () => () => {} },
  logger: { info: () => {}, warn: () => {} }, effect: () => {}, on: () => {} },
  { rootDir: '.', requireBilingual: true, devCompanionReminder: false, devCompanionReminderAfter: 20,
    approveDestructive: false, toolset: 'core' })

const registered = new Set(tools.keys())
const call = async (name, args) => {
  try { return await tools.get(name).execute(args) }
  catch (e) { return { ok: false, error: { code: 'thrown', message: String(e?.message ?? e) } } }
}

const fails = []
const ok = (name, cond, extra = '') => {
  if (!cond) fails.push(name)
  console.log(`${cond ? 'PASS' : 'FAIL'}  ${name}${extra ? '  [' + String(extra).slice(0, 200) + ']' : ''}`)
}

/** 收集对象/数组里所有字符串。 */
function strings(value, out = []) {
  if (typeof value === 'string') out.push(value)
  else if (Array.isArray(value)) for (const v of value) strings(v, out)
  else if (value !== null && typeof value === 'object') for (const v of Object.values(value)) strings(v, out)
  return out
}
/** 提取文案中出现的所有 normify_xxx 标识符（完整词）。 */
function mentioned(text) {
  return [...text.matchAll(/(?<![\w])normify_[a-z_]+(?![\w])/g)].map(m => m[0])
}

// 旧 31 面名字（core 面下均未注册）
const LEGACY = ['normify_project_init', 'normify_tree_list', 'normify_module_list', 'normify_module_get',
  'normify_search', 'normify_deps_find', 'normify_outline', 'normify_brief', 'normify_layout_get',
  'normify_module_upsert', 'normify_module_patch', 'normify_module_batch', 'normify_module_move',
  'normify_module_delete', 'normify_module_promote', 'normify_layout_upsert', 'normify_layout_delete',
  'normify_validate', 'normify_sync', 'normify_policy_get', 'normify_policy_upsert',
  'normify_change_open', 'normify_change_update', 'normify_change_list', 'normify_change_close']

// ---- 构造一个真实项目，把各原语的真实返回文案跑出来 ----
const work = mkdtempSync(join(tmpdir(), 'normify-prim-msg-'))
const projectDir = join(work, 'normify-r5')
const collected = []
const collect = (label, v) => { collected.push({ label, text: strings(v).join('\n') }); return v }

const L = (zh, en) => ({ zh, en })
const NOW = '2026-12-15T00:00:00Z'
const fm = (id, parent, apis) => ({
  uid: 'a1b2c3d4', id, parent, name: L(id, id), description: L('回归 ' + id, 'regression ' + id),
  source: [], revision: '0'.repeat(40), updated_at: NOW, fingerprint: 'pending', state: 'planned',
  ...(apis !== undefined ? { apis } : {}),
})

try {
  // R1/R2 采样：init → upsert → 各种失败路径 → validate → change
  collect('project.init', await call('normify_project', { op: 'init', dir: projectDir, root_module: { id: 'r5', name: L('r5', 'r5'), description: L('回归', 'regression') } }))
  collect('project.list', await call('normify_project', { op: 'list', dir: projectDir }))
  collect('project.status', await call('normify_project', { op: 'status', dir: projectDir }))
  collect('write.upsert', await call('normify_write', { op: 'upsert', dir: projectDir, frontmatter: fm('r5', null, []), body: '# r5\n' }))
  // 故意失败：parent 不匹配 → 该诊断的 fix 文案最容易带旧名
  collect('write.upsert.bad-parent', await call('normify_write', { op: 'upsert', dir: projectDir, frontmatter: fm('r5.x', 'nope', []) }))
  collect('write.patch.empty', await call('normify_write', { op: 'patch', dir: projectDir, id: 'r5', patch: {} }))
  collect('write.delete.missing', await call('normify_write', { op: 'delete', dir: projectDir, id: 'r5.none' }))
  collect('read.get.missing', await call('normify_read', { op: 'get', dir: projectDir, id: 'r5.none' }))
  // brief 走 module/not-found 分支——已知会带旧工具名（PRIM-1 的现场）
  collect('read.brief.missing', await call('normify_read', { op: 'brief', dir: projectDir, id: 'r5.none' }))
  collect('read.outline', await call('normify_read', { op: 'outline', dir: projectDir }))
  collect('read.layout.missing', await call('normify_read', { op: 'layout', dir: projectDir, id: 'r5' }))
  collect('check.validate', await call('normify_check', { op: 'validate', dir: projectDir }))
  collect('check.policy', await call('normify_check', { op: 'policy', dir: projectDir }))
  collect('check.drift.no-git', await call('normify_check', { op: 'drift', dir: projectDir }))
  collect('change.open.bad', await call('normify_change', { op: 'open', dir: projectDir }))
  collect('change.list', await call('normify_change', { op: 'list', dir: projectDir }))
  collect('change.close.missing', await call('normify_change', { op: 'close', dir: projectDir, id: 'nope' }))
  collect('build', await call('normify_build', { op: 'build', dir: projectDir }))
  collect('render', await call('normify_render', { op: 'render', dir: projectDir }))

  // ---- R1：旧工具名不得出现 ----
  let legacyHits = []
  for (const { label, text } of collected) {
    for (const name of LEGACY) {
      if (new RegExp('(?<![\\w])' + name + '(?![\\w])').test(text)) legacyHits.push(label + ' → ' + name)
    }
  }
  ok('R1 旧工具名不出现在 core 面返回文案里', legacyHits.length === 0, legacyHits.slice(0, 5).join('; '))

  // ---- R2：出现的 normify_xxx 必须都已注册 ----
  const unknown = []
  for (const { label, text } of collected) {
    for (const name of mentioned(text)) if (!registered.has(name)) unknown.push(label + ' → ' + name)
  }
  ok('R2 文案里提到的每个 normify_xxx 都是真实注册的工具', unknown.length === 0,
    [...new Set(unknown)].slice(0, 5).join('; '))

  // ---- R3：前缀冲突（normify_validate / normify_check 共存） ----
  const ALLTEXT = collected.map(c => c.text).join('\n')
  ok('R3 没有 normify_check({ op: "check" })({ op: "validate" }) 这类嵌套垃圾',
    !/normify_check\(\{ op: "check" \}\)\(/.test(ALLTEXT))
  ok('R3 normify_validate 被正确改写成 normify_check({ op: "validate" })',
    !/(?<![\w])normify_validate(?![\w])/.test(ALLTEXT) && /normify_check\(\{ op: "validate" \}\)/.test(ALLTEXT),
    /normify_check\(\{ op: "validate" \}\)/.test(ALLTEXT) ? 'found rewrite' : 'not found')

  // ---- R4：幂等（二次改写不产生畸形） ----
  const { rewriteLegacyToolNames: rw } = await import(new URL('../lib/core/primitives.js', import.meta.url).href)
  const prim = 'normify_write({ op: "upsert" })'
  ok('R4 已是原语写法不被二次改写', rw(prim) === prim, rw(prim))
  ok('R4b 幂等：改写两次结果不变', rw(rw(prim)) === rw(prim))

  // ---- R5：斜杠并列写法整体改写，不留裸词 ----
  const slash = '用 normify_module_batch/upsert 建子树'
  const slashOut = rw(slash)
  ok('R5 斜杠并列写法整体改写', /normify_write\(\{ op: "batch" \}\) 或 normify_write\(\{ op: "upsert" \}\)/.test(slashOut), slashOut)
  ok('R5b 不残留裸 " /upsert" 片段', !/\)\/upsert/.test(slashOut), slashOut)

  // ---- R6：边界——normify_checker 这类非工具标识符不被误改 ----
  const guard = 'normify_checker 与 normify_check 不同'
  ok('R6 不误伤以旧工具名为前缀的其它标识符',
    rw(guard) === 'normify_checker 与 normify_check 不同', rw(guard))
} finally {
  rmSync(work, { recursive: true, force: true })
}

console.log('')
if (fails.length === 0) console.log('=== 结果：全部 PASS ===')
else { console.log('=== 失败 ' + fails.length + ' 项：' + fails.join(', ') + ' ==='); process.exitCode = 1 }