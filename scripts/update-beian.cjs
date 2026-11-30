#!/usr/bin/env node
/**
 * update-beian.cjs — 备案号下来后, 一行命令更新
 *
 * 用法:
 *   node scripts/update-beian.cjs --beian="津ICP备2026XXXXXXX号-1" [--gongan="津公网安备12011602XXXXXXX号"]
 *
 * 完成:
 *   1. 改 .env.example
 *   2. 打 zip
 *   3. scp 上传
 *   4. ssh 跑 deploy.sh
 */

const fs = require('fs');
const path = require('path');
const { execSync } = require('child_process');

const ROOT = path.join(__dirname, '..');

// 解析参数
const args = process.argv.slice(2).reduce((acc, cur) => {
  const m = cur.match(/^--([^=]+)(?:=(.*))?$/);
  if (m) acc[m[1]] = m[2] || true;
  return acc;
}, {});

const BEIAN  = args.beian;
const GONGAN = args.gongan;
const DOMAIN = args.domain || process.env.NEXT_PUBLIC_DOMAIN || 'zqzxf sbd.cn';

if (!BEIAN) {
  console.error('\x1b[31m[✗] 缺少 --beian 参数\x1b[0m');
  console.error('用法: node scripts/update-beian.cjs --beian="津ICP备2026XXXXXXX号-1"');
  process.exit(1);
}

const SSH_USER = process.env.DEPLOY_SSH_USER || 'root';
const SSH_HOST = process.env.DEPLOY_SSH_HOST || '152.136.101.56';
const SSH_PORT = process.env.DEPLOY_SSH_PORT || '22';
const SSH_KEY  = process.env.DEPLOY_SSH_KEY  || path.join(process.env.USERPROFILE || '', '.ssh', 'id_rsa');
const ZIP_REMOTE = process.env.DEPLOY_ZIP_REMOTE || '/home/ubuntu/compliance-saas.zip';

const c = (color, text) => process.stdout.write(`\x1b[${color}m${text}\x1b[0m\n`);
const green = (t) => c('32', `[✓] ${t}`);
const blue  = (t) => c('34', `[i] ${t}`);
const red   = (t) => c('31', `[✗] ${t}`);
const sep   = () => console.log('\x1b[34m──────────────────────────────────────────────\x1b[0m');

sep();
c('1;32', '  备案号更新一键脚本');
sep();

blue(`新备案号: ${BEIAN}`);
if (GONGAN) blue(`新公安备案号: ${GONGAN}`);

// 1. 改 .env.example
blue('1/4 更新 .env.example...');
const envExample = path.join(ROOT, '.env.example');
let env = fs.readFileSync(envExample, 'utf8');

function setOrAppend(envText, key, value) {
  const re = new RegExp(`^${key}=.*$`, 'm');
  if (re.test(envText)) return envText.replace(re, `${key}=${value}`);
  return envText + `\n${key}=${value}\n`;
}

env = setOrAppend(env, 'NEXT_PUBLIC_BEIAN', BEIAN);
if (GONGAN) env = setOrAppend(env, 'NEXT_PUBLIC_GONGAN', GONGAN);
env = setOrAppend(env, 'WECHAT_PAY_NOTIFY_URL', `https://${DOMAIN}/api/wechat/pay/notify`);
env = setOrAppend(env, 'NEXTAUTH_URL', `https://${DOMAIN}`);

fs.writeFileSync(envExample, env, 'utf8');
fs.writeFileSync(path.join(ROOT, '.env.live'), env, 'utf8');
green('.env.example + .env.live 已更新');

// 2. 打 zip
sep();
blue('2/4 打 zip...');
try {
  execSync(`node "${path.join(ROOT, 'scripts', 'make-zip.cjs')}"`, { stdio: 'inherit' });
  green('zip 已生成');
} catch (e) {
  red('打 zip 失败');
  process.exit(1);
}

// 3. scp 上传
sep();
blue('3/4 scp 上传...');
const zipLocal = 'C:\\Users\\Administrator\\Desktop\\compliance-saas.zip';
const scpCmd = `scp -i "${SSH_KEY}" -P ${SSH_PORT} "${zipLocal}" ${SSH_USER}@${SSH_HOST}:${ZIP_REMOTE}`;
try {
  console.log(`执行: ${scpCmd}`);
  execSync(scpCmd, { stdio: 'inherit' });
  green('scp 完成');
} catch (e) {
  red('scp 失败');
  process.exit(1);
}

// 4. ssh deploy
sep();
blue('4/4 ssh deploy...');
const sshCmd = `ssh -i "${SSH_KEY}" -p ${SSH_PORT} ${SSH_USER}@${SSH_HOST} "sudo bash /opt/compliance-saas/deploy/deploy.sh"`;
try {
  console.log(`执行: ${sshCmd}`);
  execSync(sshCmd, { stdio: 'inherit' });
  green('deploy 完成');
} catch (e) {
  red('deploy 失败');
  process.exit(1);
}

sep();
c('1;32', `  ✅ 备案号 ${BEIAN} 已上线`);
sep();
console.log('\n下一步:');
console.log('  1. 浏览器访问 https://' + DOMAIN);
console.log('  2. 检查首页底部备案号显示');
console.log('  3. 检查微信支付 https 回调\n');