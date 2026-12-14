# 迁移指南（MIGRATION）

> 目标读者：从旧版本升级 Normify 的用户 / 维护者。兼容矩阵见 [COMPATIBILITY.md](COMPATIBILITY.md)。
> 当前主线：`0.7.2`（DSH 0.2.x / 0.3.x 双线）；已发布最新：`0.7.1`。

## 0. 一句话结论

| 升级路径 | 是否要迁移数据 | 要做的事 |
| --- | --- | --- |
| `0.5.4 → 0.5.5` | **不需要** | 直接升级插件；行为变化见 §2 |
| `0.5.x → 0.6.0` | **不需要**（数据格式 v1 不变） | `npm run build`（从源码用时）→ 重装 → 新开 DSH 会话；CLI 为新增能力 |
| `0.6.x → 0.7.0` | **不需要**（数据格式 v1 不变） | 默认工具面从 31 旧名切到 7 原语；旧 prompt/技能可开 `legacyTools:true` 过渡，见 §4 |
| `0.7.1 → 0.7.2` | **不需要**（数据格式 v1 不变） | 直接升级；已处于 `apis` 死锁态的项目按 §5 一条命令解锁 |
| `0.1.x` 环境 | — | **不支持**；请留在插件 `0.5.4` |

## 1. 数据格式兼容

- 结构数据 `schema_version: 1`：0.4.x 起的数据在 0.5.x / 0.6.0 / 0.7.0 **可直接读写，无需迁移**。
- 升级后先跑一次全量校验（带仓库证据）：

```bash
node lib/cli/index.js validate --project <slug> --repo-root <repo>
```

- 若 0.5.4 及以前创建过「删除型变更」，0.5.5 起引擎会自动维护 `delete_snapshot`；旧变更缺快照时按报错提示补一次 `change_update`（会自动回填），无需手写。

## 2. `0.5.4 → 0.5.5`（P0 止血）

无数据迁移。需要知道的行为变化：

| 变化 | 影响 / 动作 |
| --- | --- |
| DSH 只支持 `0.2.x`（engines `>=0.2.1-rc.1 <0.3.0`） | 0.1.x 环境留在 0.5.4；0.2.x 直接升级 |
| 产物 5 件 + `receipt.sha256`（自证链） | 校验从“读 receipt”改为 `normify verify`（sidecar → receipt → artifacts） |
| `id` 末段保留段 `index` 被拒绝 | 旧项目若有 `*.index` 叶子会报 `structure/id-reserved`：用 `normify_module_move` 改名 |
| `render.out` 只接受纯文件名 | 传路径报 `render/invalid-out`；需要换目录时渲染后移动文件 |
| `sync` 的 diff 范围校验 | 只接受 revision / `A..B` / `A...B`；`-` 开头一律拒绝 |
| 写盘原子化 | 无感知；崩溃不再留半截文件 |

## 3. `0.5.x → 0.6.0`（分层重构 + CLI，公开面兼容）

**无需数据迁移**。这是内部重构 + 新增 CLI/SBOM 的版本，工具名与数据格式保持不变。

### 3.1 包结构 / 入口

| 对象 | 0.5.x | 0.6.0 |
| --- | --- | --- |
| 包入口 `main` | `lib/index.js` | `lib/dsh/index.js`（`import '@dsh-external/dsh-normify'` 不变） |
| 新增导出 | — | `@dsh-external/dsh-normify/core`（纯 Node 引擎）、`.../cli` |
| 仓库源码分层 | `src/index.ts` / `src/tools.ts` / `src/engine/*` | `src/core/`（引擎+toolset）/ `src/dsh/`（DSH 适配层）/ `src/cli/`（CLI） |
| `lib/` 是否入 git | 是 | **否**：使用/开发前先 `npm run build`（npm 发行包内仍含 `lib/`） |
| 构建命令 | `bash scripts/build.sh` | `npm run build`（`node node_modules/typescript/bin/tsc -p tsconfig.json`） |
| 31 个工具名 | 31 个 | **仍是 31 个，名字不变** |
| 数据格式 | v1 | v1（读写兼容） |

### 3.2 升级步骤（从源码安装）

```bash
npm install
npm run build            # 生成 lib/core、lib/dsh、lib/cli、lib/types
npm test                 # 6 套测试全绿
# 重新打包/安装插件（插件管理器或 dsh plugin add），然后新开 DSH 会话
```

> 工具列表在 DSH 会话启动时快照——升级后必须**新开一个会话**才能看到 31 个工具。

### 3.3 新增：CLI

- `normify` bin → `lib/cli/index.js`；不装 bin 时用 `node lib/cli/index.js`。
- 命令与退出码见 [README「CLI」](../README.md#16-cli跨-agent--ci)；跨 agent/CI 场景不再需要 DSH。
- 新增 `verify` 子命令与 `build --verify-only`：只校验收据链，不重编译。

### 3.4 新增：结构 SBOM

- `build` 额外产出 `structure-manifest.json`（模块/API/依赖确定性清单 + 其它产物哈希 + 生成器版本），与 `receipt.json`/`receipt.sha256` 一起构成**五件产物 + 回执自证链**。

### 3.5 兼容性边界

- 旧代码若直接 `import '@dsh-external/dsh-normify'` 并依赖其导出：0.6.0 的包入口指向 `lib/dsh/index.js`，公开导出面以 `docs/SPEC.zh-CN.md` 与包 `exports` 为准；引擎级 API 请改用 `@dsh-external/dsh-normify/core`。
- 插件在 DSH 侧的安装契约不变（`dsh.bundle.patch` + `cordis.patch.yml`）。

## 4. `0.6.x → 0.7.0`（默认工具面切换，**无数据迁移**）

0.7.0 是**一次有过渡的工具面 breaking**：默认不再注册 31 个旧工具，只注册 **7 个原语**（按 `op` 分派）。
结构数据格式 v1、五件产物 + SBOM + `verify`、CLI 命令与退出码**均不变**。

### 4.1 工具面三档（插件 config）

| 配置 | 注册的工具 | 适用 |
| --- | --- | --- |
| `toolset: "core"`（默认） | 7 原语：`normify_project` / `read` / `write` / `check` / `build` / `render` / `change` | 新会话、新技能、新 prompt |
| `toolset: "core"` + `legacyTools: true` | 7 原语 + 28 不冲突旧名（过渡 1 个 minor） | 已有 prompt/技能仍引用旧名 |
| `toolset: "full"` | 仅 31 旧工具（完全回 0.6 面） | 临时回滚/兼容 |

配置在插件配置里设置（插件管理器配置 / profile 的 bundle config / `cordis.patch.yml` 的 `config`），例如：

```yaml
- insert:
    - id: dsh-normify
      name: '@dsh-external/dsh-normify'
      config: { toolset: core, legacyTools: true }   # 过渡期
```

### 4.2 升级动作

1. 升级插件 → **新开 DSH 会话**（工具列表在会话启动时快照）。
2. 先跑校验确认结构数据无异常（CLI 不受工具面影响，仍是 full 31）：

```bash
node lib/cli/index.js validate --project <slug> --repo-root <repo>   # 0 error
node lib/cli/index.js build --project <slug> && node lib/cli/index.js verify --project <slug>
```

3. 把 prompt/技能里的旧工具名换成 7 原语 `op`（映射表见 [README §7](../README.md#7-工具面7-原语legacytools-过渡) 与
   `skills/normify-gen/references/toolset.md`）；短期无法改就开 `legacyTools: true`。
4. 0.8.0 将移除 legacy 面：在此之前完成迁移（无数据迁移，只是调用面）。

### 4.3 注意

- 有 4 个旧工具**没有原语等价**：`normify_fingerprint`、`normify_module_refresh`、`normify_help`、`normify_policy_upsert`。
  过渡期开 `legacyTools:true`，或走 CLI（`normify call <tool>`）；日常流程中 `change{op:"close"}` 会自动刷新指纹并激活 planned。
- `normify_check` / `normify_build` / `normify_render` 三个名字在 0.7 是**原语语义**（需 `op`）；`legacyTools` 同时注册旧名时，
  过渡期请直接用原语 `op`，不要依赖同名旧语义。
- 旧 A/B 实验表述改为“n=1 可行性实验”，评测方法学见 [EVAL.md](EVAL.md)。

## 5. `0.7.1 → 0.7.2`（DSH 0.3.0-rc.2 兼容审计，**无数据迁移**）

0.7.2 是纯补丁：工具面、数据格式、诊断码语义都不变。只修三件事：

1. **`inject` 移除 `skills`**（`src/dsh/index.ts:11`）：0.7.1 及以前在**没有 `skill` 行**的组合（headless / sdk-minimal / 精简组合）里会整条 fiber 永久 PENDING，一个工具都注册不上。0.7.2 起自动降级（工具照常注册，只少 `normify-gen` 技能）。
   - 若你在那些组合里用过 normify 并以为"插件坏了"，升级即可恢复。
2. **`engines.dsh` 放宽到 `>=0.2.1-rc.1 <0.4.0-0`**：声明支持 0.2.x + 0.3.x；`testedDshVersion` 更新为 `0.3.0-rc.2`。
3. **容器/叶子形态与 `apis` 契机的三处死锁**（见 §5.1）。已有项目**不需要迁移**；但如果你的项目因为这个问题卡在 `change{op:"close"}` 的 0 error 门禁上，升级后仍可能保持旧状态（文件已落盘），用下面一条命令解锁。

### 5.1 `apis` 死锁的解锁方法

现象：`check{op:"validate"}` 反复报下列之一，且 `change{op:"close"}` 永远被拒：

- `api/leaf-missing`（"叶子模块必须写 apis 字段"）—— 该模块其实已经没有任何子模块了，但 `apis` 字段缺失；
- `api/non-leaf`（"非叶子（含根）模块禁止 apis 字段"）—— 该模块已经有子模块，但仍带着 `apis`。

死锁成因（0.7.1 及以前）：`promote` 在模块还没有子模块时就摘掉了 `apis`（此时按 L2 它仍是叶子 → 立刻 `leaf-missing`）；删掉最后一个子模块导致父级回落为叶子时不补 `apis`（同样 `leaf-missing`）；而补上的 `apis: []` 在之后加子模块时又不被摘除（→ `non-leaf`）。

解锁（0.7.1 或 0.7.2 都适用，只是 0.7.2 起新数据不会再进这个状态）：

```jsonc
// 报 api/leaf-missing 的模块：补一个空数组
{ "op": "patch", "id": "<模块 id>", "patch": { "apis": [] } }
```

`api/non-leaf` 在 0.7.2 下**不需要手动处理**：下次给该模块写子模块时会自动摘除并回报 `structure/api-dropped-on-promote`。若想立即修复，给它 `patch` 一个非空 `apis` 之外的路径是没用的（`patch {apis: null}` 会被 `api/type` 拒绝），推荐的做法是随便写一个子模块触发自动摘除，或直接编辑 frontmatter 删掉 `apis:` 行——但后者绕过了写工具，不推荐。

### 5.2 验证升级是否成功

```bash
node tests/regression-0.7.2.mjs     # D8a–D8e：形态/apis 契约
node tests/contract-dsh-0.3.mjs     # E1–E5：apply 返回值 / inject / output.schema
```

## 6. 版本与 DSH 跟进政策

- 插件支持 **DSH 0.2.x 与 0.3.x**（`engines.dsh: ">=0.2.1-rc.1 <0.4.0-0"`；当前实测 `0.3.0-rc.2`）；DSH 换 **minor** 时发布适配版本的插件并重跑 [COMPATIBILITY.md §3](COMPATIBILITY.md) 的清单。
- 需要旧组合时请锁定插件版本（npm 版本即契约）；不推荐用 version exemption 强行绕过 engines 门禁。
- **`engines.dsh` 判定必须走 DSH 的 `evaluatePluginCompatibility()`**，不要自己用 semver 复刻：DSH 用 `includePrerelease: true`，默认 npm 语义会给出错误结论（详见 [COMPATIBILITY.md §1.1](COMPATIBILITY.md)）。
- 每次发布更新 [COMPATIBILITY.md](COMPATIBILITY.md)，发布动作见 [RELEASE-CHECKLIST.md](RELEASE-CHECKLIST.md)。
