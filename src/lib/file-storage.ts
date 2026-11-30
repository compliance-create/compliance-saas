// =====================================================
// 服务端文件存储 (file-storage.ts)
// =====================================================
// 用途: 存放**含个人信息**的用户产物(合规报告 PDF/DOCX、法律文书 docx)。
//
// 为什么要有这个库 (2026-11-19 安全整改):
//   这两类文件以前直接落在 `public/docs/generated/` —— Next.js 会把 public/
//   当静态目录对外服务, 于是**任何人拿到 URL 就能匿名下载**,
//   而内容里含委托方公司名、逐项审核明细、量化现金流损失金额。
//   现在统一改存 `storage/<kind>/<userId>/<file>` (在 public/ 之外, 不对外服务),
//   下载一律走带鉴权的接口。
//
// 三条硬规则:
//   1. storageKey 形如 `reports/<userId>/<file>`, 每一段都必须是安全 token;
//   2. 解析出的绝对路径必须仍在 STORAGE_ROOT 之内(防目录穿越);
//   3. 文件名里的非安全字符一律替换掉, 不做「拼路径」式的拼接。
// =====================================================

import { promises as fs } from 'fs';
import path from 'path';

/** 存储根目录: <cwd>/storage (必须在 public/ 之外) */
export const STORAGE_ROOT = path.join(process.cwd(), 'storage');

/** 一级目录白名单: 只有这几种产物类型 */
export const STORAGE_KINDS = ['reports', 'legal'] as const;
export type StorageKind = (typeof STORAGE_KINDS)[number];

/** 安全 token: 字母数字下划线横线, 1~64 位 */
function assertToken(s: string, what: string): string {
  if (!/^[A-Za-z0-9_-]{1,64}$/.test(s)) {
    throw new Error(`invalid ${what}: ${JSON.stringify(s)}`);
  }
  return s;
}

/** 文件名: 字母数字点下划线横线, 1~160 位(不含路径分隔符) */
function assertFilename(s: string): string {
  if (!/^[A-Za-z0-9._-]{1,160}$/.test(s)) {
    throw new Error(`invalid filename: ${JSON.stringify(s)}`);
  }
  if (s === '.' || s === '..' || s.startsWith('.')) {
    throw new Error('invalid filename');
  }
  return s;
}

/**
 * 校验 storageKey 并返回它在磁盘上的绝对路径。
 * 形如 `reports/<userId>/<file>` —— 必须是**恰好三段**。
 */
export function resolveStoragePath(storageKey: string): string {
  const parts = storageKey.split('/');
  if (parts.length !== 3) {
    throw new Error(`invalid storage key: ${JSON.stringify(storageKey)}`);
  }
  const [kind, userId, filename] = parts;
  if (!(STORAGE_KINDS as readonly string[]).includes(kind)) {
    throw new Error(`unknown storage kind: ${JSON.stringify(kind)}`);
  }
  assertToken(userId, 'userId');
  assertFilename(filename);

  const root = path.resolve(STORAGE_ROOT);
  const full = path.resolve(path.join(root, kind, userId, filename));
  // 双保险: 即使上面校验漏了, 这里再确认一次没有跳出根目录
  if (!full.startsWith(root + path.sep)) {
    throw new Error('path traversal detected');
  }
  return full;
}

/** 把用户输入的文件名清洗成安全文件名 */
export function sanitizeFilename(name: string): string {
  const cleaned = name.replace(/[^A-Za-z0-9._-]/g, '_').replace(/^\.+/, '').slice(0, 120);
  return cleaned || 'file';
}

/**
 * 保存一个用户产物。
 * @returns storageKey (`kind/userId/file`), 存进数据库用
 */
export async function saveStoredFile(
  kind: StorageKind,
  userId: string,
  filename: string,
  buffer: Buffer,
): Promise<string> {
  if (!(STORAGE_KINDS as readonly string[]).includes(kind)) {
    throw new Error(`unknown storage kind: ${kind}`);
  }
  assertToken(userId, 'userId');
  const safeName = assertFilename(sanitizeFilename(filename));
  const dir = path.join(STORAGE_ROOT, kind, userId);
  await fs.mkdir(dir, { recursive: true });
  await fs.writeFile(path.join(dir, safeName), buffer);
  return `${kind}/${userId}/${safeName}`;
}

/** 读取一个用户产物 */
export async function readStoredFile(storageKey: string): Promise<Buffer> {
  return fs.readFile(resolveStoragePath(storageKey));
}

/** 删除一个用户产物(文件不存在不算失败) */
export async function deleteStoredFile(storageKey: string): Promise<void> {
  try {
    await fs.unlink(resolveStoragePath(storageKey));
  } catch (e: unknown) {
    if ((e as NodeJS.ErrnoException)?.code !== 'ENOENT') throw e;
  }
}

/**
 * 删除某个用户的全部存储文件(注销账号时用)。
 * @returns 删除的文件数
 */
export async function deleteUserStoredFiles(kind: StorageKind, userId: string): Promise<number> {
  assertToken(userId, 'userId');
  const dir = path.join(STORAGE_ROOT, kind, userId);
  let removed = 0;
  let entries: string[];
  try {
    entries = await fs.readdir(dir);
  } catch (e: unknown) {
    if ((e as NodeJS.ErrnoException)?.code === 'ENOENT') return 0;
    throw e;
  }
  for (const name of entries) {
    try {
      await fs.unlink(path.join(dir, name));
      removed += 1;
    } catch {
      // 单个文件删不掉不阻塞整体注销
    }
  }
  try {
    await fs.rmdir(dir);
  } catch {
    // 目录非空或不存在都无所谓
  }
  return removed;
}

/**
 * 清理**过期的**用户产物(保留期策略, 2026-11-19)。
 *
 * ⚠ 目前**没有生产调用方** —— 线上实际的清理走的是
 *   `scripts/cleanup.cjs`: 它读 `scripts/retention-policy.cjs` 这份单一数据源,
 *   按策略表统一清 storage/reports(90 天)、storage/legal(90 天)、合同原件(24 小时),
 *   并且由 cron 定时触发。
 *   保留这个函数是因为它提供了「按 kind + 天数精确清理」的能力
 *   (将来做按用户注销清理时用得上), 且有单测覆盖。
 *   ⚠ 别把「这里没有调用方」误读成「线上没在清理」—— 线上那条路在 cleanup.cjs。
 *   ⚠ 也别在这里写死天数: 期限的唯一数据源是 scripts/retention-policy.cjs。
 *
 * @param maxAgeDays 超过多少天的文件删掉
 */
export async function purgeExpiredStoredFiles(
  kind: StorageKind,
  maxAgeDays: number,
  now: Date = new Date(),
): Promise<number> {
  const dir = path.join(STORAGE_ROOT, kind);
  let entries: string[];
  try {
    entries = await fs.readdir(dir);
  } catch (e: unknown) {
    if ((e as NodeJS.ErrnoException)?.code === 'ENOENT') return 0;
    throw e;
  }
  const cutoff = now.getTime() - maxAgeDays * 24 * 3600 * 1000;
  let removed = 0;
  for (const userDir of entries) {
    const userPath = path.join(dir, userDir);
    let files: string[];
    try {
      files = await fs.readdir(userPath);
    } catch {
      continue;
    }
    for (const f of files) {
      const full = path.join(userPath, f);
      try {
        const st = await fs.stat(full);
        if (st.isFile() && st.mtimeMs < cutoff) {
          await fs.unlink(full);
          removed += 1;
        }
      } catch {
        // 忽略单个文件错误
      }
    }
  }
  return removed;
}
