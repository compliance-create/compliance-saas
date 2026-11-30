#!/usr/bin/env node
/**
 * p0-go-live.cjs — P0 上线一键脚本
 *
 * 完成:
 *   1. 改 .env.example (微信支付 https + 备案号 + 客服微信 + NEXTAUTH_URL)
 *   2. 调 make-zip.cjs 打 zip
 *   3. scp 上传到服务器
 *   4. ssh 跑 deploy.sh
 *
 * 用法:
 *   node scripts/p0-go-live.cjs --beian="津ICP备2026XXXXXXX号-1" --wechat="zqzfbd_kefu" --domain="zqzxf sbd.cn"
 *
 * 备案号没下来时, 留空占位, 备案号下来后再跑 update-beian.cjs
 *   node scripts/p0-go-live.cjs --skip-beian
 *
 * 必需配置 (在 .env 或环境变量):
 *   DEPLOY_SSH_USER   (默认 root)
 *   DEPLOY_SSH_HOST   (默认 152.136.101.56)
 *   DEPLOY_SSH_PORT   (默认 22)
 *   DEPLOY_SSH_KEY    (默认 ~/.ssh/id_rsa)
 *   DEPLOY_ZIP_REMOTE (默认 /home/ubuntu/compliance-saas.zip)
 */

const fs = require('fs');
const path = require('path');
const { execSync, spawnSync } = require('child_process');

const ROOT = path.join(__dirname, '..');

// ===== 解析参数 =====
const args = process.argv.slice(2).reduce((acc, cur) => {
  const m = cur.match(/^--([^=]+)(?:=(.*))?$/);
  if (m) acc[m[1]] = m[2] || true;
  return acc;
}, {});

const BEIAN  = args.beian  || '';
const WECHAT = args.wechat || process.env.NEXT_PUBLIC_WECHAT || '';
const DOMAIN = args.domain || process.env.NEXT_PUBLIC_DOMAIN || 'zqzxf sbd.cn';
const SKIP_BEIAN = !!args['skip-beian'];

const SSH_USER = process.env.DEPLOY_SSH_USER || 'root';
const SSH_HOST = process.env.DEPLOY_SSH_HOST || '152.136.101.56';
const SSH_PORT = process.env.DEPLOY_SSH_PORT || '22';
const SSH_KEY  = process.env.DEPLOY_SSH_KEY  || path.join(process.env.USERPROFILE || '', '.ssh', 'id_rsa');
const ZIP_REMOTE = process.env.DEPLOY_ZIP_REMOTE || '/home/ubuntu/compliance-saas.zip';

const c = (color, text) => process.stdout.write(`\x1b[${color}m${text}\x1b[0m\n`);
const green = (t) => c('32', `[✓] ${t}`);
const blue  = (t) => c('34', `[i] ${t}`);
const yellow= (t) => c('33', `[!] ${t}`);
const red   = (t) => c('31', `[✗] ${t}`);
const sep   = () => console.log('\x1b[34m──────────────────────────────────────────────\x1b[0m');

sep();
c('1;32', '  众泉咨询法商宝典 · P0 上线一键脚本');
sep();

// ===== 检查前置 =====
blue('检查前置...');
try { execSync('scp -V', { stdio: 'pipe' }); green('scp 可用'); }
catch (e) { red('scp 不可用, 请安装 Git Bash / OpenSSH'); process.exit(1); }
try { execSync('ssh -V',  { stdio: 'pipe' }); green('ssh 可用'); }
catch (e) { red('ssh 不可用, 请安装 Git Bash / OpenSSH'); process.exit(1); }
if (!fs.existsSync(SSH_KEY)) {
  yellow(`SSH key ${SSH_KEY} 不存在, 你可能需要先用 ssh-copy-id 上服务器, 或用密码方式`);
}

// ===== 1. 改 .env.example =====
blue('1/6 写入 .env.example (备案号 / 微信支付 https / 客服微信)...');
const envExample = path.join(ROOT, '.env.example');
let env = fs.readFileSync(envExample, 'utf8');

function setOrAppend(envText, key, value) {
  const re = new RegExp(`^${key}=.*$`, 'm');
  if (re.test(envText)) {
    return envText.replace(re, `${key}=${value}`);
  } else {
    return envText + `\n${key}=${value}\n`;
  }
}

// 备案号
if (!SKIP_BEIAN && BEIAN) {
  env = setOrAppend(env, 'NEXT_PUBLIC_BEIAN', BEIAN);
  green(`NEXT_PUBLIC_BEIAN=${BEIAN}`);
} else {
  yellow('备案号占位 (--beian 留空), 备案号下来跑 update-beian.cjs 更新');
}

// 客服微信
if (WECHAT) {
  env = setOrAppend(env, 'NEXT_PUBLIC_WECHAT', WECHAT);
  green(`NEXT_PUBLIC_WECHAT=${WECHAT}`);
}

// 域名
env = setOrAppend(env, 'NEXT_PUBLIC_DOMAIN', DOMAIN);
green(`NEXT_PUBLIC_DOMAIN=${DOMAIN}`);

// 微信支付 return_url 改 https
const newReturnUrl = `https://${DOMAIN}/api/wechat/pay/notify`;
env = setOrAppend(env, 'WECHAT_PAY_NOTIFY_URL', newReturnUrl);
env = setOrAppend(env, 'NEXTAUTH_URL', `https://${DOMAIN}`);
green(`WECHAT_PAY_NOTIFY_URL=${newReturnUrl}`);
green(`NEXTAUTH_URL=https://${DOMAIN}`);

fs.writeFileSync(envExample, env, 'utf8');
green(`.env.example 已更新`);

// 同时备份一份到 .env.live (用户首次部署用)
const envLivePath = path.join(ROOT, '.env.live');
fs.writeFileSync(envLivePath, env, 'utf8');
green(`.env.live 已生成 (首次部署时把生产密钥填进去再改名 .env)`);

// ===== 2. 打 zip =====
sep();
blue('2/6 打 zip...');
const makeZip = path.join(ROOT, 'scripts', 'make-zip.cjs');
try {
  execSync(`node "${makeZip}"`, { stdio: 'inherit' });
  green('zip 已生成到桌面');
} catch (e) {
  red('打 zip 失败, 查看上方错误');
  process.exit(1);
}

// ===== 3. scp 上传 =====
sep();
blue('3/6 scp 上传到服务器...');
const zipLocal = 'C:\\Users\\Administrator\\Desktop\\compliance-saas.zip';
if (!fs.existsSync(zipLocal)) {
  red(`找不到本地 zip: ${zipLocal}`);
  process.exit(1);
}
const scpCmd = `scp -i "${SSH_KEY}" -P ${SSH_PORT} "${zipLocal}" ${SSH_USER}@${SSH_HOST}:${ZIP_REMOTE}`;
try {
  console.log(`执行: ${scpCmd}`);
  execSync(scpCmd, { stdio: 'inherit' });
  green('scp 上传完成');
} catch (e) {
  red('scp 失败');
  process.exit(1);
}

// ===== 4. ssh 跑 deploy.sh =====
sep();
blue('4/6 ssh 跑 deploy.sh...');
const sshCmd = `ssh -i "${SSH_KEY}" -p ${SSH_PORT} ${SSH_USER}@${SSH_HOST} "sudo bash /opt/compliance-saas/deploy/deploy.sh"`;
try {
  console.log(`执行: ${sshCmd}`);
  execSync(sshCmd, { stdio: 'inherit' });
  green('deploy 完成');
} catch (e) {
  red('deploy 失败, 查看上方错误');
  process.exit(1);
}

// ===== 5. PM2 reload =====
sep();
blue('5/6 PM2 reload...');
const reloadCmd = `ssh -i "${SSH_KEY}" -p ${SSH_PORT} ${SSH_USER}@${SSH_HOST} "pm2 reload all && pm2 list"`;
try {
  execSync(reloadCmd, { stdio: 'inherit' });
  green('PM2 reload 完成');
} catch (e) {
  yellow('PM2 reload 失败, 可能 deploy.sh 已包含, 不影响');
}

// ===== 6. 验证 + 输出 manual-steps =====
sep();
blue('6/6 验证部署结果...');
const checkCmd = `ssh -i "${SSH_KEY}" -p ${SSH_PORT} ${SSH_USER}@${SSH_HOST} "curl -s -o /dev/null -w '%{http_code}' http://localhost:3000/"`;
try {
  const code = execSync(checkCmd, { stdio: 'pipe' }).toString().trim();
  if (code === '200') green(`首页 HTTP ${code} ✓`);
  else yellow(`首页 HTTP ${code}, 可能还在重启中`);
} catch (e) {
  yellow('验证命令失败, 手动检查');
}

sep();
c('1;32', '  ✅ P0 自动化部分完成');
sep();
console.log('\n下一步 3 件事 (必须人工完成):\n');
console.log('【SSL 证书申请】 腾讯云控制台 → SSL 证书 → 免费证书 → DNS 验证 → 申请');
console.log('                 → 下载 nginx 包 → scp 到服务器 /etc/nginx/ssl/');
console.log('                 → 编辑 /etc/nginx/conf.d/compliance.conf 加 443 + 80→443');
console.log('                 → nginx -t && systemctl reload nginx\n');
console.log('【客服微信号注册】 用你或同事的微信号, 昵称: 众泉法商宝典-客服');
console.log('                   头像: 黑底+金天平+红"众"');
console.log('                   个性签名: 法商工具 · 免费咨询 → 扫码加好友 → 7x12 客服\n');
console.log('【抖音 IP 起号】 昵称: 众泉法商宝典');
console.log('              简介: 小微企业合规工具 · 63 份官方诉状模板');
console.log('              拍 3 条 60 秒口播 (劳动合同 / 欠款催收 / 税务), 见 docs/manual-steps.md\n');
console.log('【30 天内必办合规】');
console.log('   • ICP 增值电信业务许可证 (工信部系统申请, 自办 0 元)');
console.log('   • 公安备案 (https://beian.mps.gov.cn, 在线免费)');
console.log('   • 公司经营增项"法律咨询"(天津 e 窗通, 0 元)\n');
sep();

console.log('\n备案号下来后, 一行命令更新:');
console.log('  node scripts/update-beian.cjs --beian="津ICP备2026XXXXXXX号-1"\n');