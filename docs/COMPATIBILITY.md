# 兼容性矩阵（COMPATIBILITY）

**当前结论：插件 `0.7.2` 在 DSH `0.3.0-rc.2` 上已完成兼容性审计并实测通过（真 cordis 4.2.0 组合加载、7/31/35 三种工具面注册、卸载 0 残留、7 原语全流程 + output.schema 校验）。DSH 0.2.x 仍在声明区间内；DSH 0.1.x 不支持。**

> 本文件是“插件版本 × DSH 版本 × 验证状态”的唯一矩阵。更新时间：2026-12-15。
> 重新验证命令见 §3；DSH 换 minor 时必须重跑并更新本表（政策见 [MIGRATION.md](MIGRATION.md) §5）。

> **分发渠道（2026-12-15）**：GitHub Releases（v0.5.5 / v0.6.0 / v0.7.0 / v0.7.1，含 tgz 资产）；npm 暂不发布。安装请用 GitHub Release 的 tgz 或仓库目录。

## 1. 版本矩阵

| DSH 版本 | 插件版本 | 状态 | 验证方式 / 证据 | 说明 |
| --- | --- | --- | --- | --- |
| `0.2.1-rc.5` | `0.5.5`（P0 止血） | ✅ **已验证** | `pack-smoke --all --strict`：PASS 42 / FAIL 0 / WARN 0；`pnpm pack` → 临时 DSH_HOME profile → `dsh plugin add` → dump-config 含插件层 → headless mount 无错误；真实 ToolRuntime 加载 31 工具 | `engines.dsh: ">=0.2.1-rc.1 <0.3.0"` |
| `0.2.x`（`>=0.2.1-rc.1 <0.4.0-0`） | `0.5.5+` | ✅ 支持（声明区间） | engines 区间；具体 rc 版本以 pack-smoke 重跑为准 | 0.2 线 |
| `0.2.1-rc.5` | `0.6.0` | ✅ **已验证** | `pack-smoke --all --strict`：PASS 43 / FAIL 0 / WARN 0（static 15 / contract 18 / boot 8）；tgz 267,045 B（tag 重建）；版本单源 0.6.0；`npm test`（6 套）全绿 | 结构数据 v1 不变，无迁移；工具名/数据格式不变 |
| `0.2.1-rc.5` | `0.7.0` | ✅ **已验证**（默认 7 原语；legacyTools 过渡） | `pack-smoke --all --strict`：PASS 43 / FAIL 0 / WARN 0（static 15 / contract 18 / boot 8）；platform-contract 25/25（7 原语/legacy/full 三模式）；tgz 272,967 B sha256 `4609994c…`；版本单源 0.7.0 | 默认 7 原语；`legacyTools:true` → 额外 31 旧名；`toolset:"full"` → 31 旧工具 |
| `0.2.1-rc.5` | `0.7.1` | ✅ **已验证**（issue #4 修复；工具面/数据格式不变） | `pack-smoke --all --strict`；6 套回归 + core-unit + platform-contract + perf + eval | 从 0.7.0 升级无需迁移 |
| **`0.3.0-rc.2`** | **`0.7.2`** | ✅ **已验证**（DSH 0.3 兼容审计） | 见 §4「0.3.0-rc.2 验证证据」：真 cordis 4.2.0 组合（ToolsService + native-tool-registry + normify）加载 ACTIVE、`ctx.tools.getAll()` 7/31/35、卸载 0 残留；`ctx.tools.execute()` 走完 17 步真实调用且模型侧无 `{value,content}` 双层包装；`tests/contract-dsh-0.3.mjs` E1–E5 全 PASS | `engines.dsh: ">=0.2.1-rc.1 <0.4.0-0"`；`testedDshVersion: "0.3.0-rc.2"` |
| `< 0.2.1-rc.1` 的 0.1.x | 任意 | ❌ **不支持** | 版本门禁 `incompatible-version` 会拒绝安装/启用 | 0.1.x 请留在插件 `0.5.4` |
| `>= 0.4.0` | 任意 | ❌ 未声明 | engines 上限 `<0.4.0-0` 会拒绝 | 需发布适配 0.4 的新版本 |
| Node.js `< 18` | — | ❌ 不支持 | `engines.node: ">=18"` | — |

### 1.1 `engines.dsh` 判定口径（重要）

DSH 的版本门禁**不是**默认 npm semver 语义：`@deepseek-ai/dsh-app-boot` 的 `src/plugin-compatibility.ts:51-53` 调用

```js
semver.satisfies(runtimeVersion, range, { includePrerelease: true })
```

即**预发布版本正常参与区间匹配**。据此实测（runtime = `0.3.0-rc.2`，用 `evaluatePluginCompatibility()` 直接判定）：

| `engines.dsh` | 判定 |
| --- | --- |
| `>=0.2.1-rc.1 <0.3.0` | ACCEPT（rc.2 仍落在 `<0.3.0` 里） |
| `>=0.2.1-rc.1 <0.4.0-0` | ACCEPT（本版采用） |
| `^0.3.0-rc.2` | ACCEPT（但语义上放弃 0.2 线） |
| `>=0.1.5` / `>=0.1.0-rc.7` / `*` | ACCEPT（过宽，不推荐） |
| `0.2.1-rc.2`（pin 死） | **REFUSE** |
| `workspace:^` / `""`（空） | **REFUSE** |

> 常见误判：`<0.4.0-0` 的 `-0` 上界**不会**排除 `0.3.0-rc.2`。判定请一律走 `evaluatePluginCompatibility()`，不要自己用 semver 复刻。
> `engines.dsh` 存在时 `peerDependencies` 里的 `@deepseek-ai/dsh*` 区间**完全被忽略**；`workspace:` 在 engines 里一律未满足，在 peer 里才映射为当前 runtime。

## 2. 平台与运行方式

| 项 | 状态 |
| --- | --- |
| Windows（DSH 桌面端） | ✅ 主验证平台（pack-smoke boot 档、真机安装） |
| Linux / macOS（Node CLI + CI） | ✅ CLI 与引擎为纯 Node；CI 在 ubuntu/windows × Node 20/22/24 跑 build+test+CLI smoke |
| DSH profile | 用当前运行的 profile；安装走 DSH 插件管理器 / 市场 / `dsh plugin add`（不再手改 profile） |
| 工具面（0.7.0+） | 默认 7 原语；`legacyTools:true` → 7 + 28 不冲突旧名（35 唯一工具）；`toolset:"full"` → 31 旧工具；CLI 恒为 full 31 |
| 非 DSH agent / CI | ✅ 用 `normify` CLI（`lib/cli/index.js`），不依赖 DSH 运行时 |

## 3. 重新验证（发布前/DSH 升级后必跑）

```bash
npm install
npm run build
npm test
npm run test:contract          # platform-contract（7 原语/legacy/full 三模式）+ pack-smoke --contract
node ci-contract-check.cjs
node tests/contract-dsh-0.3.mjs         # DSH 0.3 契约档（apply 返回值 / inject / output.schema）
node tests/regression-0.7.2.mjs           # 容器↔叶子形态与 apis 契约
node scripts/check-core-boundary.mjs
node --input-type=module -e "import { execFileSync } from 'node:child_process'; const out = execFileSync(process.execPath, ['lib/cli/index.js','tools'],{encoding:'utf8'}); const n = JSON.parse(out).length; if (n !== 31) throw new Error('expected 31 CLI tools, got '+n)"
node scripts/pack-smoke.mjs --all --strict      # 退出码 0 才算 PASS
```

- `pack-smoke` 需要本机 DSH 桌面端（默认探测 `D:\deepseekharness`）与 pnpm；参数与三档说明见脚本头部。
- 0.7.0 起插件默认只注册 7 原语；`pack-smoke` 的 contract 档用 full 面验证 31 旧名，platform-contract 另覆盖三模式。
- 结果 JSON 默认写在脚本 `--work` 目录，可作为发布附件证据。

## 4. `0.3.0-rc.2` 验证证据（0.7.2）

DSH 0.3.0-rc.2 上影响插件面的变化（已逐条核对源码）：

| 变化 | 影响 normify？ | 处理 |
| --- | --- | --- |
| `@deepseek-ai/dsh-tools` 需 `output{schema,render}`，每次执行都用它校验返回值（`src/pipeline.ts:671-692`） | 是 | normify 的 14 处工具定义全部带 output；返回值无 `{value,content}` 双层包装 |
| `ctx.tools.register(def)` 加 `assertToolDefinition` + `assertSupportedJsonSchema`（`src/entries.ts:40`） | 是 | 参数/output schema 全部落在受支持子集；`tests/contract-dsh-0.3.mjs` E3/E5 锁定 |
| tool registry roots（`tool-registry-native`），`ctx.tools.getAll()` 只列根的条目 | 是 | normify 只注册不读取，不受影响；实测三种工具面在 `native-tool-registry` 下均可见 |
| `ToolExecutionInput.parent` 变为 `{token,host}` 对象 | 否 | normify 不读 `parent` |
| `ToolRunContext` 新增 `deferContext()` / `concludeTurn()` | 否 | normify 不使用 |
| `run_code` 为保留工具名 | 否 | normify 未占用（E3 已锁） |
| `ctx.skills` 仍在；`register(skill)` 签名含 `invocation`/`provider`/`resourceBase` | 是 | 签名兼容；但 **`skills` 不能进 `inject`**（见 §4.1） |
| `sessionActivities` → `sessionPanelActivities`、`ctx.rewind` 移除、`ctx.agents` 取代工厂方法 | 否 | normify 无 UI 面板、不碰 rewind/agents |
| React 19 / slot DOM 变化 | 否 | normify 无 Client 侧代码（ADR-0011：0.7 不做 UI 面板） |

### 4.1 最严重的一条：`inject` 里放可选服务

Cordis 的 `inject` 语义是「缺一个依赖 ⇒ 整条 fiber **永久 PENDING**」，不是「给 undefined」。
`skills` 只在组合挂了 `@deepseek-ai/dsh-skill`（`skill` 行）时才存在——headless / sdk-minimal / 精简组合里没有。
0.7.1 及以前 `inject = ['tools', 'skills']`，后果：**那些组合里插件一个工具都注册不上**，而且 `registerSkill()` 里"skills 不可用则 warn 并继续"的降级分支永远跑不到（死代码）。

0.7.2 改为 `inject = ['tools']` + `ctx.get('skills')` 可选获取。实测：

| 组合 | 0.7.1 行为 | 0.7.2 行为 |
| --- | --- | --- |
| 有 `skill` 行（桌面/Web 标准组合） | ACTIVE，7 工具 + normify-gen | ACTIVE，7 工具 + normify-gen |
| 无 `skills` 服务 | **PENDING，0 工具** | ACTIVE，7 工具（技能降级并 warn） |

> 注意：`ctx.skills` 属性访问在未 `inject` 时会抛 `cannot get property "skills" without inject`，**`?.` 挡不住**（抛错发生在取属性那一刻）。必须用 `ctx.get('skills')`。

### 4.2 实测记录

- 真 cordis 4.2.0 组合（fake `systemPrompt` + fake `skills` + `ToolsService` + `native-tool-registry` + normify）：加载 `fiber.state=2(ACTIVE)`，`ctx.tools.getAll()` 分别见 7 / 31 / 35 个工具；`fiber.dispose()` 后工具与技能均 0 残留。
- 走真实 `ctx.tools.execute()` 的 17 步调用（init → write×4 → read×5 → check → build → verify → render → change open/close → delete）：模型侧 content 均为 `output.render()` 渲染后的 canonical value，`meta` 为 `presentationMeta` 投影，无双层嵌套。
- `tools/pre-execute` 审批钩子真实生效：`normify_write{op:"delete"|"layout_delete"}` → `kind:"ask"`；无审批通道时按 `APPROVAL_UNAVAILABLE` 拒绝（不会真的删）。
- `tools/post-execute` 伴随提醒钩子真实生效：阈值内追加提醒文本。
- `engines.dsh` 经 `evaluatePluginCompatibility()` 判定：`0.3.0-rc.2` / `0.3.0` / `0.3.9` ACCEPT，`0.4.0-rc.1` REFUSE。

## 5. 已知边界（不是兼容性问题）

- `normify_fingerprint` 的越界路径在 0.5.5 已拒绝 `../..`；显式传入的 `repoRoot` 仍按调用者给的根计算（残余低危，仍为已知边界，后续收口）。
- 结构数据目录由使用者自管（建议纳入 git），插件不托管远端。
- 插件不保证在 DSH 之外的宿主里自动注入工具；非 DSH 场景请用 CLI。
- 旧 31 工具名在 0.7 默认面不可见（需 `legacyTools`/`toolset:"full"`），属**有意 breaking**，不是兼容性缺陷。

## 6. 维护规则

1. DSH 发新 minor：先跑 §3，再改 `engines.dsh` 与上表，发布 patch；**不滥用 version exemption**。
2. 插件发版：`tag` = Release = `package.json` 版本，且本表新增一行。
3. 兼容性表述只写“已验证/未验证”，不写“应该可以”。



