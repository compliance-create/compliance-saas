#!/usr/bin/env node
/**
 * dry-env.cjs — 只测 .env 写入逻辑, 不跑 scp/ssh
 * node scripts/dry-env.cjs --beian="津ICP备2026XXXXXXX号-1" --wechat="zqzfbd-kefu"
 */
const fs = require('fs');
const path = require('path');

const args = process.argv.slice(2).reduce((acc, cur) => {
  const m = cur.match(/^--([^=]+)(?:=(.*))?$/);
  if (m) acc[m[1]] = m[2] || true;
  return acc;
}, {});

const BEIAN  = args.beian  || '';
const WECHAT = args.wechat || '';
const DOMAIN = args.domain || 'zqzxf sbd.cn';

const ROOT = path.join(__dirname, '..');
const envExample = path.join(ROOT, '.env.example');
const envLive    = path.join(ROOT, '.env.live');

let env = fs.readFileSync(envExample, 'utf8');
const before = env;
function setOrAppend(envText, key, value) {
  const re = new RegExp(`^${key}=.*$`, 'm');
  if (re.test(envText)) return envText.replace(re, `${key}=${value}`);
  return envText + `\n${key}=${value}\n`;
}

if (BEIAN)  env = setOrAppend(env, 'NEXT_PUBLIC_BEIAN', BEIAN);
if (WECHAT) env = setOrAppend(env, 'NEXT_PUBLIC_WECHAT', WECHAT);
env = setOrAppend(env, 'NEXT_PUBLIC_DOMAIN', DOMAIN);
env = setOrAppend(env, 'WECHAT_PAY_NOTIFY_URL', `https://${DOMAIN}/api/wechat/pay/notify`);
env = setOrAppend(env, 'NEXTAUTH_URL', `https://${DOMAIN}`);

// diff 显示
const beforeLines = before.split('\n');
const afterLines  = env.split('\n');
console.log('─'.repeat(60));
console.log('[DRY-RUN] 模拟写入, 不会真正修改文件');
console.log('─'.repeat(60));
console.log('\n=== 变化预览 ===');
afterLines.forEach((line, i) => {
  if (line !== beforeLines[i]) {
    console.log(`  ${i+1}: ${line}`);
  }
});
console.log('\n=== 实际写入会改: ===');
console.log('  .env.example  ←  '+envExample);
console.log('  .env.live     ←  '+envLive+' (新增, 首次部署用)');
console.log('\n=== 不做的事 ===');
console.log('  ✗ 不打 zip');
console.log('  ✗ 不 scp 上传');
console.log('  ✗ 不 ssh deploy');
console.log('\n确认无误后, 跑: node scripts/p0-go-live.cjs [same args]');