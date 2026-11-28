#!/usr/bin/env node
/**
 * AI 端口守卫的**一键运行器**。
 *
 * ⚠ 为什么不用 tsx: 本机 tsx 自带的 esbuild 二进制平台不匹配(win32-x64),
 *    跑不起来。项目里 tsx 只用于 prisma/seed.ts, 日常校验走的是
 *    「tsc 单独编译 + 裸 node 跑」的路子(见 AGENTS.md 第 13 条)。
 *
 * 做法:
 *   1. tsc 把守卫 + ai/ + 用到的 3 个站点文件编译到 .lg-guard-out/
 *      (rootDir = 仓库根 -> 相对 import 路径原样保留, 运行时不会找不到模块)
 *   2. node 跑编译产物(cwd = 仓库根, ai/datasets.ts 用 process.cwd() 找数据集)
 *   3. 删掉临时产物
 *
 * 用法: node content/labour-guide/tools/run-ai-guard.mjs
 */
import { execFileSync } from 'node:child_process';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const TOOLS = __dirname;
const REPO = path.resolve(TOOLS, '..', '..', '..');
const OUT = path.join(REPO, '.lg-guard-out');

const files = [
  path.join(TOOLS, 'verify-ai-ports.ts'),
  path.join(REPO, 'src', 'lib', 'impact-engine.ts'),
  path.join(REPO, 'src', 'lib', 'llm.ts'),
  path.join(REPO, 'src', 'lib', 'modules', 'base.ts'),
];

fs.rmSync(OUT, { recursive: true, force: true });

const tscArgs = [
  '--outDir', OUT,
  '--rootDir', REPO,
  '--module', 'commonjs',
  '--moduleResolution', 'node',
  '--target', 'ES2022',
  '--lib', 'ES2022',
  '--esModuleInterop',
  '--skipLibCheck',
  '--strict',
  '--noEmit', 'false',
  '--incremental', 'false',
  '--declaration', 'false',
  ...files.map((f) => path.relative(REPO, f)),
];

console.log('编译守卫 ...');
try {
  execFileSync(process.execPath, [path.join(REPO, 'node_modules', 'typescript', 'bin', 'tsc'), ...tscArgs], {
    cwd: REPO,
    stdio: 'inherit',
  });
} catch (e) {
  console.error('编译失败');
  process.exit(1);
}

const entry = path.join(OUT, 'content', 'labour-guide', 'tools', 'verify-ai-ports.js');
if (!fs.existsSync(entry)) {
  console.error(`编译产物没找到: ${entry}`);
  process.exit(1);
}

let code = 0;
try {
  execFileSync(process.execPath, [entry], { cwd: REPO, stdio: 'inherit' });
} catch (e) {
  code = typeof e.status === 'number' ? e.status : 1;
}

fs.rmSync(OUT, { recursive: true, force: true });
process.exit(code);
