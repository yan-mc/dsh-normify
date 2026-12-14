# 变更日志

本项目的所有显著变更都记录在此文件中。版本遵循 [Semantic Versioning](https://semver.org/)。

> **重建说明（2026-09-12）**：本源码仓在 0.1.0 之后只在本地演进，上游仓库仅有 0.1.0 提交。
> 本次依据 0.4.1 发行产物（lib/ + .d.ts）、工作区测试记录（`test-results/2026-09-12-*`）与
> 《正式规范》《使用说明》重建源码；`[0.2.0]`–`[0.4.1]` 的条目系按上述记录**追述补写**，非原始文本。


## [0.7.2] - 2026-12-15

DSH 0.3.0-rc.2 兼容审计补丁：修掉一条会让插件在精简组合里完全不加载的 `inject` 契约违反，以及容器/叶子形态切换时的 `apis` 死锁（`change_close` 被永久阻断）。工具面与数据格式不变，无迁移。

### Cordis / DSH 契约（breaking 级隐患，已修）

- **`inject` 移除 `skills`**（`src/dsh/index.ts:11`）：Cordis 的 `inject` 语义是「缺一个整条 fiber 永久 PENDING」，而 `skills` 只在组合挂了 `@deepseek-ai/dsh-skill`（`skill` 行）时才存在。此前 `inject = ['tools', 'skills']` 会让插件在 headless / sdk-minimal / 精简组合里**一个工具都注册不上**，也让 `registerSkill()` 里"skills 不可用则 warn 并继续"的降级分支变成永远跑不到的死代码。现改为 `inject = ['tools']` + `ctx.get('skills')` 可选获取（`optionalSkills()`）。
  - 实测：缺 skills 的组合由 `fiber.state=0(PENDING)、注册 0 个工具` → `fiber.state=2(ACTIVE)、注册 7 个工具`。
  - 注意 `ctx.skills` 属性访问在未 inject 时会抛 `cannot get property "skills" without inject`，`?.` 挡不住；`ctx.get()` 才是安全写法。
- **`apply()` 返回值核查**：`apply()` 返回 `undefined`（无 return 语句），符合 Cordis 契约（只接受函数 / null / undefined / Promise / 可迭代对象；返回普通对象会抛 `TypeError: Invalid effect`）。已加回归锁定（`tests/contract-dsh-0.3.mjs` E1）。
- **`engines.dsh` 放宽到 `>=0.2.1-rc.1 <0.4.0-0`、`testedDshVersion` → `0.3.0-rc.2`**：原 `>=0.2.1-rc.1 <0.3.0` 在 `includePrerelease:true` 下也能过 0.3.0-rc.2 的门禁，但语义上只声称支持 0.2 线。实测 0.3.0-rc.2 上三种工具面均 0 残留注册/注销，故把声明放宽到覆盖 0.3.x。

### 数据正确性（容器 / 叶子形态与 `apis` 契约）

L2 的判据是「有没有子模块」判定叶子 + 「`apis` 字段是否存在」判定容器非法，而文件形态（`x.md` / `x/index.md`）只是投影。此前三处路径让两者互相矛盾，形成「补 `apis` → 拆子模块 → 再晋升」的死锁，`change_close` 的 0 error 门禁被永久阻断：

- **显式 `promote` 不再误摘 `apis`**（`src/core/engine/store.ts:342` `promoteModule`）：还没有子模块时按 L2 它仍是叶子，此时摘 `apis` 会立刻 `api/leaf-missing`。改为只在真有子模块时才摘。
- **回落为叶子时自动补 `apis: []`**（`store.ts:290` `deleteModuleTree`）：删掉最后一个子模块后父级降级，原先不补 `apis` → `api/leaf-missing` 死锁。现在补空数组并回报 `structure/apis-defaulted-on-demote` warning。**同时修掉根模块这条路径**（原先 `parent.parent !== null` 的判断把根排除在外；根回落时 leaf 与 container 同路径，只能原地写）。
- **容器残留 `apis` 时加第一个子模块会摘除它**（`store.ts:224` `writeModuleFile`）：原先只在"父还在叶子路径"时才处理，`promote` 之后（父已在容器路径但带 `apis`）会漏掉 → `api/non-leaf`。现在按"父文件是否存在"统一处理，并摘空数组也摘（`stripApisForContainer` 用 `changed` 而非 `dropped.length`）。
- **`normify_module_delete` 不再吞掉警告**（`src/core/toolset.ts:837`）：`deleteModuleTree` 返回的 warnings 原先没有回传，上面那条降级提示模型看不到。

### 工具面

- 启动日志改为报告真实工具数（`core`=7 / `full`=31 / `core+legacyTools`=35），不再无脑写"31 个"。

### 测试与工具链

- 新增 `tests/regression-0.7.2.mjs`（23 项，D8a–D8e）：锁定上述三条形态/`apis` 回归 + 反向验证不会制造新死锁。
- 新增 `tests/contract-dsh-0.3.mjs`（约 100 项，E1–E5）：锁定 `apply()` 返回值、`inject` 只声明硬依赖、三种工具面注册、`output{render}` 必备、返回值非 `{value,content}` 双层包装、`output.schema` 能校验真实返回值（含错误路径）。
- `scripts/pack-smoke.mjs` 修正 engines 判定语义：DSH 门禁是 `includePrerelease: true`（`dsh-app-boot/src/plugin-compatibility.ts:51-53`），原先按默认 npm 语义误报 WARN。修正后 `static/engines/dsh` 由 WARN 转 PASS。
- `package.json` 的 `test` 脚本纳入两个新测试。

## [0.7.1] - 2026-11-03

补丁版：修复 issue #4 的文案长度校验一致性问题（工具面/数据格式不变，无迁移）。

- **诊断码前缀修正**：`checkL10n` 支持 `codePrefix`——模块=structure / API=api / 依赖=dep；`api/description-*` 与 `dep/label-*` 6 个码不再不可达，旧的 `structure/label-too-long` 不再出现。
- **宽松模式统一**：`requireBilingual:false` 时四类文案问题（name/description/api.description/dep.label）统一降级为 warning；L1 对“内容类错误（empty/too-long）”仍返回模块（结构性错误照旧阻断），避免模块被丢后误报 `api/leaf-missing`。
- **写入仍零容忍**：写路径调用点改为“任意 L1 error 即拒绝”，批量原子性不变。
- **文档/诊断表**：`reference.ts` 诊断口径修正为四个字段四种上限（name 60 / description 500 / api.description 200 / dep.label 30）；`gen-diagnostics` 支持 `@diag-codes` 注解，DIAGNOSTICS 扩到 235 码；references/format.md 补上限。
- **测试**：regression-0.5.5 增补 ⑩a–⑩d（strict error / loose warning / 旧码消失 / 模块不丢失）。

## [0.7.0] - 2026-11-03

Phase 2「形态升级」：默认工具面切换为 7 原语（breaking，配 legacyTools 过渡），补齐评测与市场分发材料。

### 工具面（breaking）

- 默认注册 7 个原语：normify_project / normify_read / normify_write / normify_check / normify_build / normify_render / normify_change（op 枚举精确约束，见 README 工具面章节）。
- 过渡：config.legacyTools=true 时同时注册旧 31 个工具名（1 个 minor 后移除）；config.toolset="full" 可完全回到旧面。
- 工具定义仍具备真实 output.schema / presentationMeta / presentCall / presentResult；destroy 操作（含 normify_write 的 delete/layout_delete）走 tools/pre-execute ask 审批。

### 评测

- 新增 eval/harness.mjs：grep / tree.json / normify CLI 三 arm × ≥20 任务 × n=3 的检索层评测；结果见 docs/EVAL-RESULTS.md；docs/EVAL.md 给出 DSH 内 LLM A/B 的 n≥3/独立 profile/预注册指标/盲评协议（本次不宣称端到端 agent 收益）。

### 分发

- 新增 docs/MARKET.md：官方 plugin market（索引源）/ dshbase / dshhub 上架材料与需用户执行的发布步骤。
- ADR-0011（Harness 内 UI 面板：0.7 不做，0.8/1.0 重评）与 ADR-0012（MCP 薄适配：默认不做，CLI-first）。

### 其他

- CLI 保持可用（内部走 full 工具集，覆盖全部领域命令）；五件产物 + SBOM + verify 与 0.6.0 一致，结构数据 v1 不变，无需迁移。
- 0.6.0 的架构/适配层/测试矩阵/性能改进全部保留。

## [0.6.0] - 2026-11-03

Phase 1「内部重构」：公开工具名/数据格式不变，新增 CLI、结构 SBOM、语义 diff、回执自证与现代化 DSH 适配层。

### 架构

- src 分层为 core（纯 Node 引擎，零 DSH 依赖）/ dsh（DSH 适配层）/ cli（跨 agent CLI）；ADR-0009 记录 Phase 1 单包内部分层、Phase 2 再抽 monorepo。
- lib/ 不再入库：构建由 node node_modules/typescript/bin/tsc -p tsconfig.json（或 npm run build）产出。
- 新增 src/core/primitives.ts：7 原语面（project/read/write/check/build/render/change）opt-in（config.toolset="core"；默认仍是 31 工具旧面，0.7.0 切换默认）。

### 新增能力

- **CLI**：normify（init/status/list/get/search/brief/validate/check/build/verify/render/sync/change/policy/diff/call/tools），JSON 输出 + 退出码约定；normify diff --from <a> --to <b> 语义化结构 diff（--fail-on-change / --fail-on-breaking 退出码 3）。
- **结构 SBOM**：structure-manifest.json（模块/API/依赖清单 + 生成器版本 + 其它产物哈希）；产物变五件 + receipt.sha256 sidecar，形成 source→manifest→产物→receipt→sidecar 的自证链；normify verify 或 normify_build{verify_only:true} 可逐件复算。
- **DSH 适配层**：真实 output.schema、presentationMeta、presentCall/presentResult 卡片、只读工具 isConcurrencySafe、destroy 操作一次性审批（tools/pre-execute ask）；bundle 增加 locale/icon/exports 上架元数据；不引 dsh-tools 运行时依赖（ADR-0010）。
- **测试与 CI**：tests/core-unit.mjs（79 用例）、tests/platform-contract.mjs（真实 ToolRuntime，22 断言）、tests/perf-smoke.mjs；CI fast/integration/contract-next 矩阵；scripts/dsh-contract-diff.mjs + 每周 dsh-watch 契约漂移检测。
- **技能**：normify-gen 321 行 → 115 行薄入口 + references/（format/validation/recipes/migration/examples）；文档体系 COMPATIBILITY/MIGRATION/RELEASE-CHECKLIST/DIAGNOSTICS。

### 性能

- 写路径索引复用：300 模块 batch 写入 42.8s → ~0.7s；单 patch 645ms → ~120ms；validate 310ms → ~100ms。

### 修复

- 单段根模块父晋升时先写后 rm 自删（根文件消失）；修正 depParam.label 误标必填。
- （0.5.5 已修）安全三破口、receipt 自哈希、index 保留段、空 batch/孤儿 upsert/坏文件读、环检测、delete change 死锁、HTML 注入、原子写。

## [0.5.5] - 2026-11-03

Phase 0「P0 止血」：对齐当前最新 DSH（0.2.x），修复审计发现的 P0 级安全、回执与数据正确性问题。

### 兼容

- `engines.dsh` 改为 `>=0.2.1-rc.1 <0.3.0`：只支持当前 DSH 线（目标运行时 DSH `0.2.1-rc.5`）；
  仍需运行在 0.1.x 的旧环境请留在 0.5.4。
- 安装文档改为 DSH 0.2.x 的插件管理器 / 插件市场 / `dsh plugin`，移除手改 profile 的过时流程。

### 安全

- `normify_sync`：`diff` 范围拒绝以 `-` 开头的选项注入（只接受 revision / `A..B` / `A...B` 文法）。
- `normify_render`：`out` 只接受纯文件名，越界报 `render/invalid-out`。
- `normify_fingerprint`：`source` 只接受仓库内 POSIX 相对路径；越界路径与符号链接按缺失处理，不再读取。

### L3 回执

- `receipt.json` 不再把自身写入 `artifacts`（自哈希逻辑上不可能自洽）；新增同目录 `receipt.sha256`
  sidecar，四件产物可逐件复算。

### 数据正确性

- `id` 末段保留段名 `index`：写入前拒绝（`structure/id-reserved`），避免与父容器同路径静默覆盖。
- 空 `module_batch`、孤儿 `module_upsert`、结构文件读取失败：显式报错（`args/empty-batch` /
  `structure/parent-not-exist`），不再静默成功。
- 环检测回归 L2：`normify_validate` 直接报环（`structure/dependency-cycle`），不再依赖渲染阶段才发现。
- `delete` 型变更单不再必然触发 `change/module-missing` 死锁，`change_close` 可正常收尾。

### 渲染与工程

- HTML `<title>` 转义、`/s+/g` → `/\s+/g` 正则修正；JSON `<` 转义保持。
- 写盘统一原子写（tmp + rename），中断不留半文件。

### 文档

- README / README_EN：安装段（DSH 0.2.x + 插件管理器）、兼容表、工具数（31）、源码规模（17 个 `.ts` / 约 7.6k 行）、
  测试套数（5 套）口径统一；移除仓库中不存在的 `check-geometry.mjs` 卖点；补齐英文版缺失的 `normify_project_init` 工具行。
- README 徽章版本更新为 0.5.5 / DSH 0.2.1-rc.5。

## [0.5.4] - 2026-09-13

本版修复**第二轮 A/B 对照实验**（题目：表格公式引擎 + CLI）暴露的 4 个**工具侧**缺陷。
实验记录：工作区 `test-results/2026-09-13-ab2-formula-engine/`。

### 修复

1. **`mode:"patch"` 静默 no-op**（最危险的"假成功"）
   `items:[{patch:{id, tags:[...]}}]`（内层 `patch` 缺失）会走 `applyPatch(module, {})` →
   返回 `ok:true, count:1` 但**一个字段都没改**。现在内层 `patch` 缺失、为 `null`、非对象或空对象时，
   直接报 **`args/invalid-patch`**，evidence 带 `got_keys` 与正确形状，`supportedFixes` 给出改写示例。
   同时 `normify_module_patch` 传**空补丁**（含"只给 `expect_updated_at`"）报 **`args/empty-patch`**，不再静默通过。
2. **`normify_module_refresh` 强依赖 git**
   `repoRoot` 不是 git 仓库时以前直接 `refresh/git-failed` 失败（实测中 agent 只能 `git init` 才能激活）。
   现在**降级**：`fingerprint` / `updated_at` 照常重算、`activate` 照常生效、`revision` 保持原值，
   并给出 `refresh/git-unavailable` 警告（附"git init && commit 后重跑即可写入真实 revision"的修法）。
3. **`change_open` 的 `acceptance` 报错笼统**
   传 `{zh,en}` 双语对象时只得到一句"必须为非空字符串数组"。现在明确到**第 N 条**：
   `acceptance 第 1 条不是非空字符串（收到 {"zh":"…","en":"…"}）：验收标准只接受纯字符串，不接受 {zh,en} 双语对象`，
   并在参数描述里写明"需要双语请写 title/intent"。
4. **`normify_help` 没有参数树**
   `topic:"tools"` 现在每个工具都带 `必填: … | 可选: …`；新增 **`topic:"tool:<工具名>"`** 打印该工具的
   完整参数树（`* 必填 / 类型 / 描述`，由注册表实时生成，与运行时校验同源）；未知工具报 `args/unknown-tool`。
   实测里 AI 为确认 `mode=patch` 的嵌套形状去读了插件源码，这条主题正是为消灭该绕路而加。

### 测试

- 新增 `tests/regression-0.5.4.mjs`（21 项断言：patch 空补丁拦截 / refresh 无 git 降级 / 参数树 / acceptance 报错）；
- `tests/regression-0.5.3.mjs` 的 `topic=tools` 断言适配"每行多了必填/可选摘要"；
- `npm test` 现串联 5 套：`engine-e2e` / `companion-e2e` / `regression-0.5.2` / `-0.5.3` / `-0.5.4`。

## [0.5.3] - 2026-09-12

本版全部来自一次**伴随编程 A/B 对照实验**（同一份规范、两个 AI：一个带插件走伴随流程、一个纯手写；
隐藏黑盒验收两组均 42/42）。实验记录见工作区 `test-results/2026-09-12-ab-companion/`。

### 新增

- **`normify_project_init`（第 31 个工具）**：初始化结构数据项目 —— 建 `normify-<slug>/` + 安装默认架构规则，
  可选 `root: {id, name, description, repository?}` 一步创建**计划态根模块**（`state: planned`、`fingerprint: pending`、
  `source: []`，之后 `module_refresh` 落地激活）。幂等。

### 修复

1. **`normify_help` 忽略入参**：0.5.2 只有一份固定字段速查，实测中 AI 为拿准 `change_open` / `layout_upsert` /
   `change_close` 的参数名只能去读插件源码。现在支持 `topic`：`fields`（默认）/ `deps` / `renders` / `flow` / `tools` /
   `policy` / `errors` / `all`；**未知主题返回 `args/invalid-topic` 并列出可用主题**（不再静默忽略）。
   `topic=tools` 由注册表实时生成工具清单（名称 + 行为 + 描述），不会再与代码漂移。
2. **缺少项目初始化通道**：
   - `normify_change_open` 现在按写工具语义 `resolve(create: true)` 自动创建结构数据目录与默认架构规则
     （此前报 `project/no-modules`，实验里只能靠 `module_batch {items: [], dry_run: true}` 绕过）；
   - `normify_project_init` 提供显式入口；
   - `normify_brief` 遇到不存在的模块时返回可执行 `hint`（先 init / 先建树 / 或改用 `task` 参数）。
3. **批量诊断缺少因果链**：L1 校验失败的模块会被移出批次工作集，导致 1 条 `structure/label-too-long`
   连带出 N 条 `dep/target-missing`（实验里 1 个根因报成 4 个 error，AI 读源码才定位到）。
   现在：
   - 连带诊断改报 **`dep/target-dropped`** / **`structure/parent-dropped`**，message 与
     `evidence.root_cause_code` / `evidence.root_cause` 直接点明根因；
   - 失败响应新增 `root_causes: [{module, code, message}]` 与 `hint`，`detail.dropped_by_l1` 同步提供。

### 变更（引导，不阻断）

- **新增聚合 warning `dep/unanchored`**：两端都声明了 API、却没写 `from_api` / `to_api` 的箭头会被汇总成一条 warning
  （条数 + 前 3 条示例），提示"API 直连"才能把箭头钉到具体 API 行上。
  实验数据显示这条引导确有价值：结构数据里 110 条 API、54 条箭头、**0 条锚定**，等于白丢渲染器最精细的一层。
  **引导不等于放宽**：`from_api` / `to_api` 写错键仍然是 `dep/from-api-invalid` 的 error。

### 测试

- 新增 `tests/regression-0.5.3.mjs`（21 项断言）锁定以上 4 点；`ci-contract-check.cjs` 的工具数契约 30 → 31，
  并断言 `normify_project_init` / `normify_help` / `normify_module_batch` 必须存在；`npm test` 串联 4 套测试。

## [0.5.2] - 2026-09-12

### 修复（三处会写坏数据的真实缺陷）

1. **`normify_module_upsert` 必填表丢失**（工具契约）
   `moduleParams()` 返回的是**已编译**的 JSON Schema，被 `params({ frontmatter: moduleParams() })` 再编译一次时，
   内层的对象级 `required: [...]` 被整段丢掉 → `normify_module_upsert.parameters.required === undefined`，
   `frontmatter` 的 9 个必填字段在模型侧与运行时校验里全部消失（空参调用不会被拦截）。
   修复：`moduleParams()` 改为返回**作者态** schema（`required: true` 内联），由外层 `params()` 统一编译；
   `toJsonSchema()` 同时改为**幂等**（保留并合并对象级 `required` 数组），嵌套复用不再丢约束。
   **实测**：`required = ["frontmatter"]`，`frontmatter.required` 9 项齐全，空参调用返回 `args/missing`。

2. **`normify_module_move` 迁移渲染数据只搬文件、不重写内容**
   迁移时按字节复制 `renders/*.json`，`id` / `order` / `groups.children` / `edge_hints` 仍停留在旧 id 世界；
   旧父级的 `order` 也仍指向已迁出的子模块 → move 之后 `normify_validate` 立刻报
   `layout/id-mismatch`、`layout/order-child`、`layout/group-child`、`layout/groups-empty`、`layout/hint-endpoint`。
   修复：迁移时用新 id 重写全部渲染数据字段（并按新子模块集合过滤），**旧父级**去掉已迁出子模块的引用
   （`order` / `groups` / `edge_hints`，空组与空字段整体删除、`mode: groups` 无组时一并摘除），
   **新父级**把新 id 补进 `order`；`dry_run` 的 `detail.layout_rewrites` 会列出这些原地重写。
   渲染数据本身解析失败时按原样搬运并回报 `layout/unparsed-carried` 警告（不再静默）。
   **实测**（回归用例）：move 前 0 error → 修复前 move 后 8–9 error → 修复后 0 error。

3. **叶子晋升为容器时 API 留在容器上**
   `writeModuleFile()` 的父级自动晋升、`promoteModule()` 的显式晋升都只是把 `x.md` 改成 `x/index.md`，
   不清理父模块 frontmatter 里的 `apis` → 晋升后项目必然卡在 `api/non-leaf`（容器不允许声明 API）。
   修复：两条晋升路径都会摘掉容器上的 `apis`（无 API 时仍走原来的"改名即晋升"，字节不变），
   并回报 `structure/api-dropped-on-promote` 警告，附**丢失的 API 键清单**与修复建议（写回合适的叶子）；
   `normify_module_upsert` / `normify_module_promote` / `move` / `batch` / `patch` / `refresh` 都会把该警告带回。

### 变更

- **API 默认全展开**：渲染数据 `max_api_rows` 缺省改为 **0（全部展开）**；修复前缺省为 6（超出折叠成 `+N`）。
  需要收窄时显式写 1..48。渲染数据不写该字段 = 全展开，既有数据集无需改动即按新默认渲染。
- 新增 `tests/regression-0.5.2.mjs`（34 项断言）锁定以上三处缺陷；`tests/companion-e2e.mjs` 中"记录 0.4.1 缺陷"
  的断言反转为"必须重写内容，且 move 后 L2 = 0 error"。

## [0.5.1] - 2026-09-12

### 修复（渲染器：消除"线互相重叠/线压线"）

上一版仍有若干层出现连线共线重叠。逐层几何自检（28 层）定位后修复了四处：

1. **路由只看"不撞框"，不看"不压线"** —— 首选分支原来取"第一条不穿过别的框的候选"就返回，
   于是它可能正好压在先画的线上；现在改为**取 violations==0 的候选**（不穿框 / 不压已画线 / 不横穿自身框 / 端口法向正确），
   没有完全干净的路径时再退化为"违规最少"。
2. **API 锚定端口没有端口分离** —— 同一个 API 行常被多条边共用（"API 直连"箭头），都钉在同一个点上必然共线；
   现在按到达顺序在行内做 ±5.5px 扇形分离，仍落在该 API 行（行高 13px）内。
3. **API 端口在上下边时被放到框内部** —— API 行是"横排的一行"，纵向边上没有对应的行位置；
   现在上下边退回按边均匀分离（否则端口落在框内，连线横穿自己的框）。
4. **连线可以横穿自己源/目标框** —— `segClear` 会整块跳过源/目标框；新增 `segEntersRect` 检查（内缩 2px，
   贴端口的那一小段不算），并把首/末段"沿节点边滑行"也计入违规。

另将节点/分组间距 GX/GY 由 170 调到 220（密集层需要更多可用的自由通道）。

**修复后实测**：28 层全量几何自检 —— **线压线 0 处、越界 0、贴框 0、贴组框 0**（修复前：model 层 7 处、engine 层 3 处、template 层 1 处、root 层 1 处）。
仅最密集的 engine 层（14 节点 / 36 条同层箭头）仍有 7 处"线从节点框下穿过"（走线在节点之下，不重叠）。

## [0.5.0] - 2026-09-12

### 变更（面向"指导和伴随项目开发"的放开）

- **取消模块数量/深度上限**：删除 `MAX_DEPTH = 12` 的硬性结构限制（`splitId` / `idFromFilePath` / `module_move` /
  `module_check` 中的深度校验全部移除，文案同步更新）。树可以按"单一功能单元"一直下钻，深度不再成为合并模块的理由；
  若某个项目确实需要限制层级，用架构规则 `policy.yml` 的 `max-depth` 规则（`maxDepth` 放宽到 1..64，按 scope 生效）显式声明。
- **API 行数可配**：渲染器每个节点的 API 明细行不再写死 4 行；新增渲染数据字段 `max_api_rows`（0 = 全部展开，1..48，
  缺省 6），由 `normify_layout_upsert` 写入。配合更细的模块粒度，叶子的 API 基本可以全部展开、箭头也能精确锚定到 API 行。
- SKILL 同步：目标深度改为"不设上限"、单批上限 40 → 200 放宽（原子性不变）、新增"每叶 API 尽量 3–5 条"的粒度指引。
- 规则速查/字段速查去掉段数上限描述。

### 说明

- 这两个改动都是"减少人为限制、提升结构精细度"，不改变既有数据的合法性：老数据集（≤12 段、API 行 ≤4 展示）在新版本下
  依然 0 error，只是可以继续拆得更细、API 展示得更全。

## [0.4.1] - 2026-09-12

### 修复

- `normify_sync` 漏报未跟踪的新文件：`gitChangedFiles` 追加 `git ls-files --others --exclude-standard`，
  新建但未 commit 的文件现在会出现在 `new_files` 并给出建议模块。

### 变更

- **渲染器 v3（最终）**
  - 连线只走自由通道，节点框保持 ≥16px 净空（线不贴框）；候选路径做框体/组框碰撞检测（线不穿框）；
  - 全局车道坐标注册表 + 按负载择路（线不压线）；外侧合成车道兜底；
  - `viewBox` 由全部几何包围盒动态计算（线不出视口）；
  - 叶子框内展示 API 明细行（最多 4 行 + `+N`），精确边按 `from_api/to_api` 锚定 API 行端口（API 直连）；
  - 跨层依赖聚合为虚线 `×N`（默认隐藏，工具栏或 `?agg=1` 开启，悬停看明细）；缩放与悬停高亮。

## [0.4.0] - 2026-09-12

### 新增

- **伴随开发**：`state`（active / planned / deprecated）+ `replacement` + `tags`；计划态先建树、实现后
  `normify_module_refresh({ ids, activate: true })` 激活；源码未落地时禁止假激活。
- **架构规则 policy.yml**：`forbid-dependency` / `dependency-direction` / `acyclic` / `max-depth` /
  `cross-tree` / `naming` 六类规则，项目创建自动安装，`normify_validate` / `normify_build` / `normify_check` 强制执行；
  `normify_policy_get` / `normify_policy_upsert` 管理。
- **变更日志 changes/<id>.json**：`normify_change_open/update/list/close`；`close` 0 error 强制
  （刷新指纹并激活 → validate → build → 标记 verified + `revision.after`）。
- **编辑算子**：`normify_module_patch`（`expect_updated_at` 并发保护 + `dry_run`）、
  `normify_module_batch`（原子，失败整批回滚）、`normify_module_move`（保 uid、级联 parent、重写全项目 `deps.to`、渲染数据随迁）。
- **指引与预检**：`normify_brief`（目标模块/影响面/规则约束/验收清单）、`normify_check`（拟建模块与依赖预检）。
- **sync v2**：脏子树 / 新增文件→建议模块 / 失效 source / API 增删与破坏性变更 / planned 进度与可激活清单。
- 可选提醒钩子 `devCompanionReminder`（默认关）：连续写 N 个文件后提示同步结构树。
- 工具数 15 → **30**。

## [0.3.0] - 2026-09-12

### 新增

- **渲染数据集 `renders/`**：与容器模块一一对应的可读性数据（`order` / `groups` / `mode` / `reading` / `edge_hints`），
  由 `normify_layout_get/upsert/delete` 维护，`normify_build` 编入 `tree.json.layouts`。
- 渲染器按渲染数据绘制：语义分组框、阅读顺序、车道与边提示、边去重。

### 变更

- id 段数上限 8 → **12**；下钻粒度放开（按单一功能单元拆分，鼓励 100–1000+ 模块）。

## [0.2.0] - 2026-09-12

### 变更

- 适配 DeepSeek Harness `0.1.5-rc.2` / DSHEAC AIO 桌面端。
- 工具名 `normify.x.y` → **`normify_x_y`**（provider-safe：`^[a-zA-Z0-9_-]+$`）。
- 新增 bundle 层 `cordis.patch.yml` 与 `package.json > dsh.bundle.patch`，改由 bundle 声明装载。
- 工具 `parameters` 在交给模型前编译为**标准 JSON Schema**（属性内联 `required` 提升为对象级 `required`、
  补 `additionalProperties: false`）；新增必填参数守卫与统一错误载荷。
- 只读工具标记 `isConcurrencySafe`，可由 dsh 并发调度器并行调用。

## [0.1.0] - 2026-09-06

### 新增

- **生成器**：`normify-gen` 技能（初始全量生成 + 增量再生成策略）+ 14 个 `normify.*` 工具
  - 模块 CRUD（`module.get/list/upsert/delete/promote`，写时 L1 校验、文件形态自动晋升/降级）
  - 全项目零容忍校验 `normify.validate`（结构/叶子/API/边/多树/文件映射/仓库证据）
  - 编译冻结 `normify.build`（tree.json / outline.md / api-index.json / receipt.json，SHA-256）
  - 增量同步计划器 `normify.sync`（git diff → 脏子树定位）
  - 检索 `normify.search`、反查 `normify.deps.find`、大纲 `normify.outline`、渲染 `normify.render`
  - 项目/树清单 `normify.tree.list`、字段速查 `normify.help`
- **数据模型 v1**：单一元素"模块"（uid / 路径式 id / parent 单方向引用 / 双语 name+description / source+revision+fingerprint 证据 / 叶子专属 apis / 出向 deps）
  - 多树原生支持（每树一个单段 id 根；跨树箭头零新语法）
  - 严格 YAML 子集（frontmatter 解析带行号诊断）
  - 诊断协议：subject / evidence / supportedFixes（面向 LLM 自修复）
- **渲染器 v1**：单文件交互式 HTML
  - 逐层下钻 / 悬停介绍 / 面包屑 / 一键中英切换 / 明暗主题
  - 深链接（#module / #api / #tree / #view=outline|apis / ?lang / ?theme）
  - 正交圆弧连线：避让框体、车道偏移去重、按 kind 着色、智能标签避让
  - 模块名入框居中：自适应字号 + 双行折行 + 截断
  - API 聚合惰性展开 + API 浏览器（过滤 + 窗口化）
  - 多树根选择器与跨树箭头标注

### 工程

- 插件入口运行时注册 14 工具 + `normify-gen` 技能（`ctx.skills.register`，无需 cordis patch）
- 运行时依赖 vendored（schemastery + cosmokit，相对路径补丁），避免注入环境包名解析问题
- 构建双路径：本地 vendor-ts 工具链 / npm 通用路径（CI 友好）
- 端到端验证：引擎层 node 直测、工具层子代理验收、渲染层无头浏览器几何分析（0 线穿框 / 0 文字出框）
