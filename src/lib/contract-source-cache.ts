// =====================================================
// 原始合同文件暂存
// =====================================================
// 用途: 导出「修订版 Word」时必须基于**原始 docx** 注入修订,
//       才能保留表格/字体/排版。只存纯文本的话版式会全部丢失。
// 安全: 文件名由服务端生成的随机 id 决定, 且严格校验字符集, 防目录穿越。
// 清理: 超过 TTL 的缓存文件自动清理。
//
// 2026-11-08 修复说明 (问题 #4):
//   之前 sweep() 只在 saveSourceDocx() 里被调用, 也就是「下次有人上传新合同
//   才会顺带清理上一批」。生产上如果没人再上传, 用户上传的合同原件就会
//   无限期留在磁盘上 (实测线上 .cache/contract-review/ 里有 10/25 上传的
//   粽子合同, 到 11/8 还没清 —— 14 天)。合同原件是用户商业秘密, 不能这样。
//
//   现在由 `scripts/cleanup.cjs` 独立定时脚本负责 (crontab 每 30 分钟一次),
//   上传时的 sweep() 保留作为兜底。
//   ⚠ 原本想在 Next 的 instrumentation.ts 里挂 setInterval, 但 instrumentation
//   会被编到 edge runtime, 引入 node:fs 直接导致构建失败
//   (UnhandledSchemeError: Reading from "node:fs" is not handled by plugins),
//   所以改成独立 Node 脚本 —— 不依赖 Next 打包, 更稳。
// =====================================================
import { promises as fs } from 'node:fs';
import path from 'node:path';
import crypto from 'node:crypto';

const DIR = path.join(process.cwd(), '.cache', 'contract-review');
const TTL_MS = 24 * 60 * 60 * 1000; // 24 小时
const LOCK_PATH = path.join(DIR, '.sweep.lock');
const LOCK_STALE_MS = 15 * 60 * 1000; // 锁超过 15 分钟视为异常残留, 强制接管
const ID_RE = /^[a-f0-9]{24}$/;

async function ensureDir() {
  await fs.mkdir(DIR, { recursive: true });
}

/** 保存原始合同, 返回 cacheId */
export async function saveSourceDocx(buffer: Buffer): Promise<string> {
  await ensureDir();
  const id = crypto.randomBytes(12).toString('hex');
  await fs.writeFile(path.join(DIR, `${id}.docx`), buffer);
  // 上传时顺带扫一次 (兜底, 不依赖定时任务也能清)
  void sweep();
  return id;
}

/** 读取原始合同; 不存在返回 null */
export async function loadSourceDocx(cacheId: string): Promise<Buffer | null> {
  if (!ID_RE.test(cacheId)) return null;
  try {
    return await fs.readFile(path.join(DIR, `${cacheId}.docx`));
  } catch {
    return null;
  }
}

/**
 * 清理过期缓存
 *
 * 用独占锁文件防止多进程重复清理: 生产是 PM2 cluster (instances: max),
 * 每个 worker 进程都会跑上传兜底清理, 没有锁会同时删同一批文件。
 */
export async function sweep(): Promise<void> {
  let locked = false;
  try {
    await ensureDir();
    try {
      // wx = 独占创建, 失败说明别的进程正在清
      const fh = await fs.open(LOCK_PATH, 'wx');
      await fh.close();
      locked = true;
    } catch {
      // 锁已存在: 判断是不是僵尸锁
      try {
        const st = await fs.stat(LOCK_PATH);
        if (Date.now() - st.mtimeMs > LOCK_STALE_MS) {
          await fs.unlink(LOCK_PATH).catch(() => undefined);
          const fh = await fs.open(LOCK_PATH, 'wx');
          await fh.close();
          locked = true;
        }
      } catch {
        // stat 失败(已被别人删) → 放弃本次清理, 下个周期再来
      }
      if (!locked) return;
    }

    const files = await fs.readdir(DIR);
    const now = Date.now();
    let removed = 0;
    for (const f of files) {
      if (f === '.sweep.lock') continue;
      if (!f.endsWith('.docx')) continue;
      const p = path.join(DIR, f);
      try {
        const st = await fs.stat(p);
        if (now - st.mtimeMs > TTL_MS) {
          await fs.unlink(p);
          removed++;
        }
      } catch {
        // 文件已被其他进程删掉, 忽略
      }
    }
    if (removed > 0) {
      console.log(`[contract-cache] 清理过期合同原件 ${removed} 个`);
    }
  } catch {
    // 清理失败不影响主流程
  } finally {
    if (locked) {
      await fs.unlink(LOCK_PATH).catch(() => undefined);
    }
  }
}
