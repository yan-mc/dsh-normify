import type { Diagnostic, Module, ModuleFile, SourceRef } from './types.js';
import type { Dirent } from 'node:fs';
import { readdir, readFile, rename, rm, mkdir, realpath } from 'node:fs/promises';
import { existsSync, readdirSync } from 'node:fs';
import { join, dirname, resolve, relative, sep } from 'node:path';
import { createHash } from 'node:crypto';
import { spawnSync } from 'node:child_process';
import { deriveParent, isValidId, moduleFilePath, slugify } from './ids.js';
import { parseModuleText, serializeModule } from './frontmatter.js';
import { deleteLayoutFile } from './layout.js';
import { installDefaultPolicy } from './policy.js';
import { diag } from './diag.js';
import { isInside, writeFileAtomic } from './atomic.js';
export const PROJECT_PREFIX = 'normify-';
export class NormifyError extends Error {
    code: string;
    constructor(code: string, message: string) {
        super(message);
        this.code = code;
        this.name = 'NormifyError';
    }
}
export interface ProjectRef {
    dir: string;
    slug: string;
}
/** 解析结构数据目录：dir 显式给出，或 normify-<project> 落在 rootDir 下。create=true 时自动创建空项目目录（仅写工具使用）。 */
export async function resolveProject(rootDir: string, args: { project?: string; dir?: string }, opts: { create?: boolean } = {}): Promise<ProjectRef> {
    const root = resolve(rootDir);
    const ensureModules = async (p: string): Promise<void> => {
        if (!existsSync(join(p, 'modules'))) {
            if (opts.create) {
                await mkdir(join(p, 'modules'), { recursive: true });
                // 项目创建时自动安装默认架构规则（acyclic 等），让后续设计模块即受约束
                await installDefaultPolicy(p);
            }
            else {
                throw new NormifyError('project/no-modules', '目录不存在或缺少 modules/：' + p);
            }
        }
    };
    if (args.dir !== undefined && args.dir.trim() !== '') {
        const p = resolve(root, args.dir);
        const base = p.split(sep).pop() ?? '';
        if (!base.startsWith(PROJECT_PREFIX)) {
            throw new NormifyError('project/dir-name', '结构数据目录名必须以 ' + PROJECT_PREFIX + ' 开头，如 normify-demo-repo（实际: ' + base + '）');
        }
        await ensureModules(p);
        return { dir: p, slug: base.slice(PROJECT_PREFIX.length) };
    }
    if (args.project !== undefined && args.project.trim() !== '') {
        // 兼容误传：project 含路径特征（斜杠/盘符）时按目录处理
        if (/[\/\\:]/.test(args.project)) {
            const p = resolve(root, args.project);
            const base = p.split(sep).pop() ?? '';
            if (!base.startsWith(PROJECT_PREFIX)) {
                throw new NormifyError('project/dir-name', '结构数据目录名必须以 ' + PROJECT_PREFIX + ' 开头，如 normify-demo-repo（实际: ' + base + '）');
            }
            await ensureModules(p);
            return { dir: p, slug: base.slice(PROJECT_PREFIX.length) };
        }
        const slug = slugify(args.project);
        const p = resolve(root, PROJECT_PREFIX + slug);
        await ensureModules(p);
        return { dir: p, slug };
    }
    throw new NormifyError('project/required', '必须提供 project（项目 slug）或 dir（结构数据目录绝对路径）');
}
export function listProjects(rootDir: string): ProjectRef[] {
    const root = resolve(rootDir);
    let entries: string[] = [];
    try {
        entries = readdirSync(root, { withFileTypes: true }).filter(e => e.isDirectory()).map(e => e.name);
    }
    catch {
        return [];
    }
    return entries
        .filter(n => n.startsWith(PROJECT_PREFIX))
        .map(n => ({ slug: n.slice(PROJECT_PREFIX.length), dir: join(root, n) }))
        .sort((a, b) => a.slug.localeCompare(b.slug));
}
async function walk(dir: string, base: string, out: string[]): Promise<void> {
    let entries: Dirent[];
    try {
        entries = await readdir(dir, { withFileTypes: true });
    }
    catch {
        return;
    }
    for (const e of entries) {
        const rel = base === '' ? e.name : base + '/' + e.name;
        if (e.isDirectory())
            await walk(join(dir, e.name), rel, out);
        else if (e.name.endsWith('.md'))
            out.push(rel);
    }
}
export async function listModuleFiles(projectDir: string): Promise<string[]> {
    const out: string[] = [];
    await walk(join(projectDir, 'modules'), '', out);
    return out.sort();
}
/** 找模块现有文件（容器 index.md 优先，其次叶子 x.md）。 */
export function findModuleFile(projectDir: string, id: string): string | null {
    if (!isValidId(id))
        return null;
    const container = moduleFilePath(projectDir, id, true);
    if (existsSync(container))
        return container;
    const leaf = moduleFilePath(projectDir, id, false);
    if (existsSync(leaf))
        return leaf;
    return null;
}
export async function loadAllModules(projectDir: string): Promise<{ files: ModuleFile[]; errors: Diagnostic[]; warnings: Diagnostic[] }> {
    const errors: Diagnostic[] = [];
    const warnings: Diagnostic[] = [];
    const files: ModuleFile[] = [];
    for (const rel of await listModuleFiles(projectDir)) {
        const abs = join(projectDir, 'modules', rel.replace(/\//g, sep));
        let text: string;
        try {
            text = await readFile(abs, 'utf8');
        }
        catch (error) {
            errors.push(diag('error', 'input/read', '无法读取模块文件', { path: rel }, { reason: String(error) }, []));
            continue;
        }
        const parsed = parseModuleText(text, rel);
        errors.push(...parsed.errors);
        warnings.push(...parsed.warnings);
        if (parsed.module !== null) {
            files.push({ module: parsed.module, body: parsed.body, file: rel });
        }
    }
    return { files, errors, warnings };
}

/** 进程内项目索引：批量写/移动/刷新时复用一次解析结果，消除 O(M×N) 重复全量加载（P1-04）。 */
export interface ProjectIndex {
    files: ModuleFile[];
    errors: Diagnostic[];
    warnings: Diagnostic[];
}
/** 从 loadAllModules 结果建索引（或直接传 index 复用）。 */
export function createProjectIndex(loaded: { files: ModuleFile[]; errors?: Diagnostic[]; warnings?: Diagnostic[] }): ProjectIndex {
    return { files: [...loaded.files], errors: loaded.errors ?? [], warnings: loaded.warnings ?? [] };
}
export function indexFind(index: ProjectIndex, id: string): ModuleFile | undefined {
    return index.files.find(f => f.module.id === id);
}
/** 新增/替换索引中的一个模块文件（id 不变，file 可随晋升/降级变化）。 */
export function indexUpsert(index: ProjectIndex, file: ModuleFile): void {
    const at = index.files.findIndex(f => f.module.id === file.module.id);
    if (at >= 0)
        index.files[at] = file;
    else
        index.files.push(file);
}
export function indexSetFile(index: ProjectIndex, id: string, relFile: string): void {
    const entry = indexFind(index, id);
    if (entry !== undefined)
        entry.file = relFile;
}
export function indexRemove(index: ProjectIndex, ids: Iterable<string>): void {
    const set = new Set(ids);
    index.files = index.files.filter(f => !set.has(f.module.id));
}
/** 判断某模块当前是否为容器（有子模块或是根）。 */
export function isContainer(module: Module, all: Module[]): boolean {
    if (module.parent === null)
        return true;
    return all.some(m => m.parent === module.id);
}
/** 写入模块文件；自动晋升父模块（leaf 文件 → index.md）。 */
/**
 * 晋升为容器时 API 必须下放到叶子：摘掉容器上的 apis，并给出丢失的 API 键清单。
 * `apis: []` 也要摘：L2 的 `api/non-leaf` 判据是"字段是否存在"，不是"是否非空"；
 * 漏掉空数组会让"容器回落为叶子时补 apis: []"的自救在下次晋升时炸成 api/non-leaf 死锁。
 */
function stripApisForContainer(file: ModuleFile): { module: Module; dropped: string[]; changed: boolean } {
    if (file.module.apis === undefined)
        return { module: file.module, dropped: [], changed: false };
    const dropped = file.module.apis.map(a => a.protocol + ':' + a.path);
    const next: Module = { ...file.module, updated_at: new Date().toISOString() };
    delete next.apis;
    return { module: next, dropped, changed: true };
}
/**
 * 容器回落成叶子（删除最后一个子模块 / 晋升后又没有子模块）时必须补上 `apis` 字段。
 * L2 的 `api/leaf-missing` 判据是"没有任何模块以它为 parent"，与文件形态无关，
 * 因此容器形态文件（index.md）在没有子模块时同样要满足叶子契约。
 */
function ensureLeafApis(file: ModuleFile): { module: Module; added: boolean } {
    if (file.module.apis !== undefined)
        return { module: file.module, added: false };
    return { module: { ...file.module, apis: [], updated_at: new Date().toISOString() }, added: true };
}
function apisDefaultedWarning(id: string, rel: string): Diagnostic {
    return diag('warning', 'structure/apis-defaulted-on-demote', '模块回落为叶子（' + id + '）：已补 apis: []，请按需补上该模块自身的接口', { module: id }, { file: rel }, ['若该模块有对外接口，用 upsert/patch 把它们写进 apis']);
}
function apiDropWarning(id: string, rel: string, dropped: string[]): Diagnostic {
    return diag('warning', 'structure/api-dropped-on-promote', '模块晋升为容器（' + id + '）：容器不允许声明 API，已从容器上摘除 ' + (dropped.length > 0 ? dropped.join('、') : 'apis（空数组）'), { module: id }, { file: rel, dropped_apis: dropped }, ['把这些 API 写到合适的叶子子模块的 apis 字段上']);
}
export async function writeModuleFile(projectDir: string, module: Module, body: string, index?: ProjectIndex, opts: { fsync?: boolean } = {}): Promise<{ file: string; promoted: string[]; warnings: Diagnostic[] }> {
    const promoted: string[] = [];
    const warnings: Diagnostic[] = [];
    // 传入索引时复用（批量/移动场景），否则单次加载；不再在每次写时全量重解析（P1-04）。
    const loaded: ProjectIndex = index ?? await loadAllModules(projectDir);
    const all = loaded.files.map(f => f.module);
    const container = isContainer(module, all);
    const target = moduleFilePath(projectDir, module.id, container);
    const existing = findModuleFile(projectDir, module.id);
    if (existing !== null && existing !== target) {
        await rename(existing, target);
        promoted.push(module.id);
    }
    await mkdir(dirname(target), { recursive: true });
    await writeFileAtomic(target, serializeModule(module, body), opts);
    const relTarget = relative(projectDir, target).replace(/\\/g, '/');
    if (index !== undefined)
        indexUpsert(index, { module, body, file: relTarget });
    const parentId = deriveParent(module.id);
    // 本条写入让 parentId 必然有了子模块 ⇒ 父模块是容器，L2 不允许它带 apis 字段。
    // 既要覆盖"父还在叶子路径（leaf → index.md 晋升）"，也要覆盖"父已在容器路径但残留 apis"
    // （显式 promote 之后才加第一个子模块，就是后者的典型形态，原先漏掉了）。
    if (parentId !== null) {
        const parentLeaf = moduleFilePath(projectDir, parentId, false);
        const parentContainer = moduleFilePath(projectDir, parentId, true);
        const parentFile = loaded.files.find(f => f.module.id === parentId);
        if (parentFile !== undefined) {
            const relParentContainer = relative(projectDir, parentContainer).replace(/\\/g, '/');
            const stripped = stripApisForContainer(parentFile);
            if (stripped.changed) {
                await mkdir(dirname(parentContainer), { recursive: true });
                await writeFileAtomic(parentContainer, serializeModule(stripped.module, parentFile.body ?? ''), opts);
                if (parentLeaf !== parentContainer)
                    await rm(parentLeaf, { force: true });
                warnings.push(apiDropWarning(parentId, relParentContainer, stripped.dropped));
                if (index !== undefined)
                    indexUpsert(index, { module: stripped.module, body: parentFile.body ?? '', file: relParentContainer });
                if (parentLeaf !== parentContainer)
                    promoted.push(parentId);
            }
            else if (parentLeaf !== parentContainer && existsSync(parentLeaf)) {
                // 无 API 需要摘除：保持原有的"改名即晋升"（字节不变）
                await mkdir(dirname(parentContainer), { recursive: true });
                await rename(parentLeaf, parentContainer);
                if (index !== undefined)
                    indexSetFile(index, parentId, relParentContainer);
                promoted.push(parentId);
            }
        }
    }
    return { file: relTarget, promoted, warnings };
}
/** 删除模块及其子树（含空目录清理与父模块降级）。 */
export async function deleteModuleTree(projectDir: string, id: string): Promise<{ deleted: string[]; demoted: string | null; warnings: Diagnostic[] }> {
    const warnings: Diagnostic[] = [];
    const { files } = await loadAllModules(projectDir);
    const all = files.map(f => f.module);
    if (!all.some(m => m.id === id)) {
        throw new NormifyError('module/not-found', '模块不存在：' + id);
    }
    const toDelete = new Set([id]);
    let grew = true;
    while (grew) {
        grew = false;
        for (const m of all) {
            if (!toDelete.has(m.id) && m.parent !== null && toDelete.has(m.parent)) {
                toDelete.add(m.id);
                grew = true;
            }
        }
    }
    const order = all.filter(m => toDelete.has(m.id)).sort((a, b) => b.id.length - a.id.length);
    const deleted: string[] = [];
    for (const m of order) {
        const file = findModuleFile(projectDir, m.id);
        if (file !== null) {
            await rm(file, { force: true });
            deleted.push(m.id);
        }
    }
    await pruneEmptyDirs(join(projectDir, 'modules'), deleted);
    // 结构删除时同步清理对应的渲染数据（避免孤儿 layout 阻断校验）
    for (const deletedId of deleted)
        await deleteLayoutFile(projectDir, deletedId);
    const parentId = deriveParent(id);
    let demoted: string | null = null;
    if (parentId !== null) {
        const remaining = all.filter(m => !toDelete.has(m.id));
        const parentStill = remaining.find(m => m.id === parentId);
        // 根模块（parent === null）同样会回落为叶子：它的 leaf 与 container 是同一路径，
        // 不能 rename，只能原地补 apis。原先排除 parent === null 会漏掉根模块这条路径。
        if (parentStill !== undefined && !remaining.some(m => m.parent === parentId)) {
            const container = moduleFilePath(projectDir, parentId, true);
            if (existsSync(container)) {
                const leaf = moduleFilePath(projectDir, parentId, false);
                await mkdir(dirname(leaf), { recursive: true });
                if (leaf !== container)
                    await rename(container, leaf);
                await deleteLayoutFile(projectDir, parentId);
                demoted = parentId;
                // 回落为叶子：L2 要求叶子必须有 apis 字段（api/leaf-missing 是 error），补空数组避免死锁
                const fallen = await loadAllModules(projectDir);
                const fallenFile = fallen.files.find(f => f.module.id === parentId);
                if (fallenFile !== undefined) {
                    const fixed = ensureLeafApis(fallenFile);
                    if (fixed.added) {
                        await writeFileAtomic(leaf, serializeModule(fixed.module, fallenFile.body ?? ''));
                        warnings.push(apisDefaultedWarning(parentId, relative(projectDir, leaf).replace(/\\/g, '/')));
                    }
                }
            }
        }
    }
    return { deleted, demoted, warnings };
}
async function pruneEmptyDirs(base: string, deletedIds: string[]): Promise<void> {
    const dirs = new Set<string>();
    for (const id of deletedIds) {
        const segs = id.split('.');
        for (let i = 1; i <= segs.length; i++) {
            dirs.add(join(base, ...segs.slice(0, i)));
        }
    }
    const sorted = [...dirs].sort((a, b) => b.length - a.length);
    for (const d of sorted) {
        try {
            const entries = await readdir(d);
            if (entries.length === 0)
                await rm(d, { force: true });
        }
        catch {
            /* 非空或不存在则跳过 */
        }
    }
}
/** 叶子晋升容器：x.md → x/index.md。 */
export async function promoteModule(projectDir: string, id: string): Promise<{ file: string; warnings: Diagnostic[] }> {
    const warnings: Diagnostic[] = [];
    const container = moduleFilePath(projectDir, id, true);
    const leaf = moduleFilePath(projectDir, id, false);
    const rel = relative(projectDir, container).replace(/\\/g, '/');
    if (existsSync(container)) {
        return { file: rel, warnings };
    }
    if (!existsSync(leaf)) {
        throw new NormifyError('module/not-found', '模块不存在：' + id);
    }
    await mkdir(dirname(container), { recursive: true });
    const loaded = await loadAllModules(projectDir);
    const file = loaded.files.find(f => f.module.id === id);
    // L2 判定叶子看的是"有没有子模块"，不是文件形态：还没有子模块时它仍是叶子，
    // 此时摘 apis 会让 api/leaf-missing 立刻报错，所以只在真有子模块时才摘。
    const nowHasChild = loaded.files.some(f => f.module.parent === id);
    const stripped = file !== undefined && nowHasChild ? stripApisForContainer(file) : null;
    if (file === undefined || stripped === null || !stripped.changed) {
        await rename(leaf, container);
        return { file: rel, warnings };
    }
    // 容器不允许声明 API：晋升时摘下并回报丢失清单（否则 L2 立刻 api/non-leaf）
    await writeFileAtomic(container, serializeModule(stripped.module, file.body ?? ''));
    await rm(leaf, { force: true });
    warnings.push(apiDropWarning(id, rel, stripped.dropped));
    return { file: rel, warnings };
}
/** 仓库当前 HEAD（40 位 SHA）。 */
export function gitHead(repoRoot: string): { sha: string | null; error: string | null } {
    const result = spawnSync('git', ['-C', repoRoot, 'rev-parse', 'HEAD'], { encoding: 'utf8' });
    if (result.error !== undefined)
        return { sha: null, error: 'git 不可用：' + result.error.message };
    if (result.status !== 0)
        return { sha: null, error: 'git rev-parse 失败：' + String(result.stderr ?? '').slice(0, 200) };
    const sha = String(result.stdout).trim();
    if (!/^[a-f0-9]{40}$/.test(sha))
        return { sha: null, error: 'git HEAD 不是 40 位 SHA：' + sha };
    return { sha, error: null };
}
/**
 * 校验 git diff 范围参数：只允许 revision/range 文法，禁止以 `-` 开头（防选项注入）、
 * 禁止空白/NUL/引号等控制字符。任何不合法输入都不进入子进程。
 */
const GIT_SPEC = /^[A-Za-z0-9._/@{}^~:+-]+(?:\.\.\.?[A-Za-z0-9._/@{}^~:+-]+)?$/;
export function isValidDiffSpec(spec: string): boolean {
    if (spec.length === 0 || spec.length > 512)
        return false;
    if (spec.startsWith('-'))
        return false;
    if (spec.includes('--'))
        return false;
    return GIT_SPEC.test(spec);
}
/** git 变更文件清单（增量再生成的输入）。 */
export function gitChangedFiles(repoRoot: string, diffSpec: string): { files: string[] | null; error: string | null } {
    const spec = diffSpec.trim() === '' ? 'HEAD' : diffSpec.trim();
    if (!isValidDiffSpec(spec)) {
        return { files: null, error: '非法的 git diff 范围：' + JSON.stringify(diffSpec) + '（只接受 revision 或 A..B / A...B 形式，且不能以 - 开头）' };
    }
    const result = spawnSync('git', ['-C', repoRoot, 'diff', '--name-only', '--no-color', '--no-ext-diff', spec, '--'], { encoding: 'utf8', maxBuffer: 32 * 1024 * 1024 });
    if (result.error !== undefined) {
        return { files: null, error: 'git 不可用：' + result.error.message };
    }
    if (result.status !== 0) {
        return { files: null, error: 'git diff 失败（exit ' + result.status + '）：' + String(result.stderr ?? '').slice(0, 300) };
    }
    const changed = String(result.stdout).split(/\r?\n/).map(s => s.trim()).filter(s => s.length > 0);
    // 新增但未 add 的文件（AI 开发中最常见的“新文件”形态）也纳入同步建议
    const untracked = spawnSync('git', ['-C', repoRoot, 'ls-files', '--others', '--exclude-standard', '--'], { encoding: 'utf8', maxBuffer: 32 * 1024 * 1024 });
    if (untracked.error === undefined && untracked.status === 0) {
        for (const f of String(untracked.stdout).split(/\r?\n/).map(s => s.trim())) {
            if (f.length > 0 && !changed.includes(f))
                changed.push(f);
        }
    }
    return { files: changed, error: null };
}
/** 仓库内相对路径是否安全（无绝对/反斜杠/空段/..），用于 fingerprint 的 source 白名单。 */
export function isSafeRepoRelative(p: string): boolean {
    if (typeof p !== 'string' || p.length === 0 || p.length > 240)
        return false;
    if (p.startsWith('/') || /^[A-Za-z]:/.test(p) || p.includes('\\'))
        return false;
    const segs = p.split('/');
    return !segs.some(s => s === '' || s === '.' || s === '..');
}
/** fingerprint 单文件最大读取量（防御超大文件/设备文件拖垮校验）。 */
const FINGERPRINT_MAX_BYTES = 8 * 1024 * 1024;
/** source 文件集合的 SHA-256 指纹（全量哈希，v1 不做采样）。越界/不安全路径按缺失处理并在 missing 中列出。 */
export async function fingerprintOf(repoRoot: string, sources: SourceRef[]): Promise<{ hash: string | null; missing: string[] }> {
    const paths = [...new Set(sources.map(s => s.path))].sort();
    const missing: string[] = [];
    const rootAbs = resolve(repoRoot);
    const hash = createHash('sha256');
    for (const p of paths) {
        if (!isSafeRepoRelative(p)) {
            missing.push(p);
            continue;
        }
        const abs = join(rootAbs, p);
        try {
            const real = await realpath(abs);
            if (!isInside(rootAbs, real)) {
                missing.push(p);
                continue;
            }
            const buf = await readFile(real);
            if (buf.byteLength > FINGERPRINT_MAX_BYTES) {
                missing.push(p);
                continue;
            }
            hash.update(p);
            hash.update('\0');
            hash.update(buf);
        }
        catch {
            missing.push(p);
        }
    }
    return { hash: missing.length > 0 ? null : hash.digest('hex'), missing };
}
export function sha256Text(text: string): string {
    return createHash('sha256').update(text, 'utf8').digest('hex');
}
