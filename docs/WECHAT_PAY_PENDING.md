# 微信支付接入 —— 挂起台账

> **状态**：⏸️ **挂起**（2026-11-27 用户决定：微信支付的问题先记录下来，放到一边，等指令再动）—— 2026-12-12 起**代码侧的硬阻塞已解除**，只剩两项外部材料（APIv3 密钥 + AppID）等着用户去商户平台取
> **最后更新**：2026-12-12（第四十七版）
> **配套文档**：`docs/WECHAT_PAY_SETUP.md`（操作步骤）、`AGENTS.md` 第 58/90–94 条（规则）

本文件是**唯一**的「微信支付还差什么、差在哪儿、怎么补」的事实台账。
**不要**凭记忆或翻聊天记录判断进度 —— 以本文件 + 商户平台实际页面为准。

---

## 一、一句话现状

代码侧**全部就绪并已上线**（第四十六 + 四十七版），缺的**只有商户平台上的外部材料**。

**2026-12-12 更新：原先那条硬阻塞已解决。** 此前代码 3 处硬编码只认平台证书，而本商户号
走的是「微信支付公钥」验签模式 → 公钥被丢弃 → 回调验签列表为空 → 回调一律 401 →
**付了钱不开通**；第四十六版已让两种模式都支持。

现在**只差两项外部材料**：① APIv3 密钥（32 位）② AppID（必须绑到商户号 `1005562681`）。
（公钥 ID 是**可选项**，代码已支持，不阻塞。）

**2026-12-12 再更新（第四十七版）：就绪度判据漏判，已修。** 生产实测发现：`.env` 里真正写的
APIv3 密钥是 `mock-api-v3-key-32-bytes-long-1234`（34 位），而旧判据只拦
`your-32-char-api-v3-key` 这**一个字面量** → 漏判 → 「只差 AppID」时通道会判成 ready →
定价页对外打勾「支持微信支付」→ 用户付款 → 回调解不开 → **付了钱不开通**。
第四十七版把判据改成**按格式**判定（10 位数字商户号 / 32 位字母数字密钥 / wx 开头 AppID /
40 位十六进制序列号）—— 占位符必然不合格式，以后再换一种占位符写法也照样拦得住。

**生产侧当前状态（2026-12-12 实测）**：

| 项 | 状态 |
|---|---|
| 三个证书 → `/opt/compliance-saas/certs/` | ✅ 已归位（600/700），`check-wechat-certs.cjs` 自检 5 项全过，`verifyMode=wechatpay_public_key` |
| `.env` 商户号 / 序列号 / 通知 URL / 公钥路径 | ✅ 已写入并**回读比对一致**（备份 `.env.bak-20261212-175220`） |
| APIv3 密钥 | ❌ 仍是占位值 → 通道 `not_ready` |
| AppID | ❌ 仍是占位值 → 通道 `not_ready` |
| 公钥 ID | ⚪ 未配（可选，不阻塞） |

---

## 二、已验证拿到的东西（不用再找）

| 材料 | 值 / 位置 | 验证方式 |
|---|---|---|
| 微信支付商户号 | `1005562681` | 商户平台截图 |
| 商户 API 证书序列号 | `7F25A7D8ABA59B4DB5DE035DA2D116274CD098F7`（40 位十六进制） | 从 `apiclient_cert.pem` 解析，与商户平台显示**完全一致** |
| 商户私钥 | `apiclient_key.pem`（RSA 2048 可解析） | 与 `apiclient_cert.pem` 是**同一对**（配不上每次签名都会被拒） |
| 商户证书 | `apiclient_cert.pem`，主体 `CN=1005562681 \| OU=众泉咨询服务（天津）有限公司`，有效期 2026-11-17 → 2031-11-16 | 证书解析 |
| 证书包原件 | `1005562681_20261121_cert.zip`（6,654 字节 MD5 `02714e4b5cb0574f89bd297d77f1a51e`） | 含 `apiclient_cert.p12` / `.pem` / `apiclient_key.pem` / `README_CN.txt` |
| **微信支付公钥** | `wechatpay_public_key.pem`（451 字节，**SPKI `BEGIN PUBLIC KEY`**，RSA 2048）<br>SHA256 `f91d04ef1e5648696618e5c294beb86e69fa1574875ef5b59a2f0a1a1b8ab17a` | 2026-11-24 收到并实测通过 |

**本地归位位置**（仓库外，不进交付包）：

```
C:\Users\Administrator\.minimax-agent-cn\projects\_work\wechat-certs\
  apiclient_key.pem            1704 字节
  apiclient_cert.pem           1598 字节
  apiclient_cert.p12           2846 字节
  wechatpay_public_key.pem      451 字节   ← 2026-11-24 新增
  README_CN.txt                1774 字节
```

不进包的三重保险：`make-zip.cjs` 的 `ROOT` 就是仓库目录（`_work` 是兄弟目录）＋ `EXCLUDE_DIRS` 含 `_work` ＋ `EXCLUDE_FILE_PATTERNS` 含 `/\.pem$/`。

---

## 三、还缺什么（3 项：① 已完成；②③ 是外部输入；④ 可选）

### ① ✅ 已完成（2026-12-12 · 第四十六版）：代码已同时支持「平台证书」和「微信支付公钥」

**这一项已经做完了。** 下面是当时的判断依据（保留作背景）与**实际落地清单**。

商户平台「账户中心 → API安全」页面右上角写着「**当前验证模式：公钥**」，
「微信支付公钥」卡片显示「**已启用**，2026年11月17日申请」，
而 4 张卡片里**没有「平台证书」入口** → 本商户号走的是**微信支付公钥**验签。

**公钥模式下回调头 `Wechatpay-Serial` 带的是「微信支付公钥 ID」（`PUB_KEY_ID_...`）**，
不是平台证书序列号；文件形态是 `BEGIN PUBLIC KEY`（SPKI），不是 `BEGIN CERTIFICATE`。

**官方依据**（微信支付文档）：

- 「APIv3概述」：验签支持 2 种方式 ——「**微信支付公钥模式（推荐使用）**」与「平台证书模式（有效期 5 年，每 5 年需换一次，对系统实现要求较高）」。
- 「接入易错点」：「同一商户号的平台证书与微信支付公钥作用相同…长期使用时应**择一**作为验签模式；**切换期间允许并存，但必须按 `Wechatpay-Serial` 同时兼容两种模式**」。
- 「如何从平台证书切换成微信支付公钥」：新申请商户号若从未对接过平台证书模式，**无需切换**，直接按公钥模式做。

**因此代码不能只认公钥，要双模式兼容、按 serial 路由** —— 这样将来灰度或回切都不会挂。

**实测证据（2026-11-24，本机）**：

```
文件形态: BEGIN PUBLIC KEY / END PUBLIC KEY, 9 行
createPublicKey() 解析: OK, rsa, modulusLength 2048
含私钥材料: false
SHA256: f91d04ef...b17a  (与附件名 hash 段一致 → 传输后未改动)

现有筛选逻辑会怎么判这个文件:
  loadPlatformCerts() 只认 BEGIN CERTIFICATE  -> false   ← 被丢掉
  check-wechat-certs.cjs L99 同样判断          -> false   ← 报「文件里没有 CERTIFICATE 段」
  放宽后 (加 BEGIN PUBLIC KEY)                  -> true    ← 收进来

验签机制自洽性(造同形态公钥自签自验):
  自签自验              : true    ← 机制通
  反证 报文改一字节      : false
  反证 时间戳对不上      : false
```

**好消息：验签函数本身一行都不用改。** `crypto.createPublicKey()` 同时吃 X.509 证书和裸公钥 PEM。

**⚠️ 一个诚实的限制**：本地**证明不了**这份公钥就是微信那张 —— 对应的私钥在微信侧。
只能等**真实回调**或**查单应答**来了看验签过不过。这是唯一能确证的方式。

#### ✅ 实际落地清单（2026-12-12 · 第四十六版）

**A. `src/lib/payment-capability.ts`**

| 改了什么 |
|---|
| 新增 `isVerifyMaterialPem()`：`BEGIN CERTIFICATE`（平台证书）**或** `BEGIN PUBLIC KEY`（公钥）都算验签材料 |
| 新增 `verifyMaterialPresent()`，取代原 `platformCertPresent()` —— 按同一套判据查平台证书 / 微信支付公钥 / `certs/platform_cert/*.pem` |
| `CertPaths` 新增 `publicKeyPath`（env `WECHAT_PAY_PUBLIC_KEY_PATH`，默认 `./certs/wechatpay_public_key.pem`） |
| `evaluatePaymentCapability()` 入参 `platformCertExists` → `verifyMaterialExists`；缺失项文案改为「微信支付验签材料(平台证书或微信支付公钥)」 |

**B. `src/lib/wechat-pay.ts`**

| 改了什么 |
|---|
| `loadPlatformCerts()` → `loadVerifyMaterials()`；`loadPlatformCert()` → `loadVerifyMaterial()`；`platformCertExists()` → `verifyMaterialExists()` |
| 候选路径新增 `./certs/wechatpay_public_key.pem`（env `WECHAT_PAY_PUBLIC_KEY_PATH`） |
| `queryWechatOrder()`：先取**原文** → 验微信应答签名 → 验不过就抛错（**失败即拒**）→ 才 `JSON.parse` |

**C. `src/lib/wechat-notify.ts`**

| 改了什么 |
|---|
| `evaluateNotify()` 入参 `platformCerts` → `verifyMaterials`；新增可选入参 `publicKeyId` |
| 公钥模式下不再拿「平台证书序列号」比对（裸公钥没有序列号），改为比对 `WECHAT_PAY_PUBLIC_KEY_ID`；**不配也能跑**（验签靠签名本身，不靠 serial 放行） |
| 新增导出 `verifyWechatResponseSignature()`（微信应答验签）、`isWechatpayPublicKeyPem()`；新增常量 `WECHATPAY_PUBLIC_KEY_ID_PREFIX = 'PUB_KEY_ID_'` |

**D–F. 三个部署/运维脚本**

| 文件 | 改了什么 |
|---|---|
| `deploy/check-wechat-certs.cjs` | 同时支持两种模式；输出 JSON 新增 `verifyMode` 字段（`platform_cert` / `wechatpay_public_key`） |
| `deploy/set-wechat-pay.sh` | 硬性要求 `platform_cert.pem` → 改成「`platform_cert.pem` **或** `wechatpay_public_key.pem` 至少有一个」；支持可选的 `WECHAT_PAY_PUBLIC_KEY_ID` |
| `deploy/verify-wechat-pay.cjs` | 文件清单同样二选一 |
| `scripts/payment-reconcile.cjs` | `channelReady()` 同样二选一（原来只认平台证书 → 公钥模式下会一直「安静跳过」） |

**G. env / 模板 / 文档**

- 新增 `WECHAT_PAY_PUBLIC_KEY_PATH`（默认 `./certs/wechatpay_public_key.pem`）、`WECHAT_PAY_PUBLIC_KEY_ID`（**可选**）
- `deploy/wechat-seed.env.example` 已同步（验签材料二选一 + 可选的 `WECHAT_PAY_PUBLIC_KEY_ID`）
- `docs/WECHAT_PAY_SETUP.md` 已同步（原「账户中心 → API安全 → **平台证书** 下载」对本商户号不适用，已改成「**微信支付公钥 → 管理公钥 → 下载公钥**」）

**H. 守卫（重点，防止再退化）**

⚠⚠ **旧测试全绿是假象**：`tests/unit/wechat-notify.test.cjs` 里那把「模拟平台证书」的密钥，
实际生成方式就是 **SPKI 裸公钥**，但它**绕过了筛选函数**，直接把 PEM 塞进 `evaluateNotify`
→ 那行 `pem.includes('BEGIN CERTIFICATE')` **从来没被任何测试碰过**。

- 新增 `tests/unit/wechat-public-key-mode.test.cjs`：**16 项，含 3 条反证**
  - 直接覆盖**真实筛选函数** `loadVerifyMaterials()`（不再只测下游纯函数）
  - 能力判定 `verifyMaterialPresent()`、回调验签行为、对账脚本 `channelReady()` 认公钥
  - 反证组：把筛选条件改回只认证书 / 删掉公钥分支 / 能力判定退回只认证书 → **守卫必须报红**
- 已注册进 `tests/run-all.sh`（现共 87 步）

### ① 之二、第四十七版：就绪度判据漏判（生产实测踩出来的）—— ✅ 已完成

**起因**：把三个证书归位到生产、重算就绪度时发现，生产 `.env` 里的 APIv3 密钥写的是
`mock-api-v3-key-32-bytes-long-1234`（34 位，含 `-`），而旧判据只拦 `your-32-char-api-v3-key`
**这一个字面量** → **漏判** → 「只差 AppID」时通道会判成 `ready` → 定价页对外打勾
「支持微信支付」→ 用户付款 → 回调拿错密钥解不开 → **付了钱订阅不开通**。

**改了什么**（`src/lib/payment-capability.ts`，判据仍是单一事实源）：

| 改了什么 |
|---|
| 判据从「非空 + 拦某几个占位符字面量」改成**按格式**判定：`MCH_ID_RE = /^[0-9]{10}$/`、`API_V3_KEY_RE = /^[A-Za-z0-9]{32}$/`、`MP_APP_ID_RE = /^wx[0-9A-Za-z]{10,}$/`、`CERT_SERIAL_RE = /^[0-9A-Fa-f]{40}$/` |
| 占位符白名单（`PLACEHOLDER_MCH_IDS` / `PLACEHOLDER_API_KEYS`）删除 —— 占位符必然不合格式，以后换写法也拦得住 |
| `src/lib/wechat-pay.ts` 的 `isPaymentConfigured()` 共用同一纯函数 → 定价页与下单接口口径自动一致 |

**守卫**（`tests/unit/payment-claims.test.cjs`）：

- 「缺一样就掉链子」的用例从 11 种扩到 **19 种**，其中包含**生产 .env 里真实那一串** 34 位 mock 密钥
- 反证组：新增 3 条 —— 商户号 / 密钥 / AppID 的格式判据被废掉 → **守卫必须报红**
- ⚠ 顺手修了一个**反证机制本身的隐患**：原来编译产物的目录名是
  `label.replace(/[^\w-]/g, '_')` —— 中文 label 全被洗成同长度的下划线，**长度相同就撞车**；
  撞车 → require 命中旧缓存 → 反证读到**没变异**的代码 → 判据恒绿 → 反证变摆设。
  现在用**序号**保证目录唯一，并**显式清 `require.cache`**。

### ② 缺 APIv3 密钥（32 位字母数字）—— **不是文件，是「设置」** —— ⚠️ **仍是外部输入，未解决**

商户平台「账户中心 → API安全 → **解密回调 → APIv3密钥 → 未设置 → 【设置】**」

- 自己设 32 位字母数字（或用随机生成）
- ⚠ **提交后页面只显示这一次**，当场抄下来；关掉后商户平台**再也看不到**，只剩「已设置 + 修改日期」
- 忘了只能「修改」重设 → **服务器的 `.env` 必须同步改**，否则回调解不开
- 用途：回调解密（AES-256-GCM）+ 查单/退款接口加密
- ⚠ **不许用「商户APIV2密钥」代替** —— 那是老 APIv2 接口用的，与 V3 互不影响

### ③ 缺 AppID —— 不是文件，这个页面也没有 —— ⚠️ **仍是外部输入，未解决**

- 在**微信公众平台**（公众号 / 开放平台网站应用）→「基本配置」→ AppID（`wx` 开头）
- 或商户平台「产品中心 → AppID 授权管理」看已授权的
- 代码里强制要求（`isPaymentConfigured()` 检查 `WECHAT_MP_APP_ID`）
- ⚠ **AppID 必须绑到商户号 `1005562681`**，否则下单被拒（第 92 条：这类错只有真调一次接口才暴露）

### ④ 公钥 ID —— ✅ **可选，不阻塞，代码已支持**

「管理公钥」弹窗里会显示，形如 `PUB_KEY_ID_...`。
此前用户贴过 `PUB_KEY_ID_0111201142722026111700381957003400` —— **需去弹窗核对是不是这串**。

- 配了 → 能第一时间发现「微信换公钥了」
- 不配 → **也能跑**（验签靠签名本身，不靠 serial 放行）
- ⚠ **绝不能填进 `WECHAT_PAY_CERT_SERIAL`** —— 那个必须保持 40 位十六进制的
  `7F25A7D8ABA59B4DB5DE035DA2D116274CD098F7`
- 代码侧已就位：`evaluateNotify()` 的 `publicKeyId` 入参 + env `WECHAT_PAY_PUBLIC_KEY_ID`（可选）

---

## 四、商户平台上还要配的两处（代码管不了）

| 位置 | 填什么 |
|---|---|
| 账户中心 → 产品中心 → **支付配置** → 支付回调 URL | `https://zqzxfsbd.cn/api/wechat/pay/notify` |
| 账户中心 → 产品中心 → **退款管理 → 退款结果通知地址** | **同一个地址**（第 90 条：这是**另一处**设置，只配支付回调那处 → 退款通知收不到 → 用户退钱了权益还留着） |
| 账户中心 → 账户设置 → API安全 → 预留信息 | 手机号 + 邮箱（结算/退款通知发不到你手上） |

---

## 五、落地顺序（等指令后按这个走）

1. **用户**：商户平台设 APIv3 密钥（当场抄）+ 确认 AppID + 核对公钥 ID
   —— ⚠️ **仍未做**（外部材料，只能用户自己去商户平台取；公钥 ID 可选）
2. **用户**：上传三个证书到服务器 —— ✅ **已完成**（2026-12-12：已归位到
   `/opt/compliance-saas/certs/`，`apiclient_key.pem` / `apiclient_cert.pem` /
   `wechatpay_public_key.pem`，权限 600，目录 700；本地与服务器 SHA256 一致）
   ```bash
   ssh ubuntu@152.136.101.56 "mkdir -p /home/ubuntu/wechat-certs"
   scp "C:/Users/Administrator/.minimax-agent-cn/projects/_work/wechat-certs/apiclient_key.pem" "C:/Users/Administrator/.minimax-agent-cn/projects/_work/wechat-certs/apiclient_cert.pem" "C:/Users/Administrator/.minimax-agent-cn/projects/_work/wechat-certs/wechatpay_public_key.pem" ubuntu@152.136.101.56:/home/ubuntu/wechat-certs/
   ```
   > 现在传是安全的：`set-wechat-pay.sh` 要求「`platform_cert.pem` **或** `wechatpay_public_key.pem` 至少有一个」，
   > 一个都没有就 `err` 退出、`.env` 一个字节都不写。（公钥模式传 `wechatpay_public_key.pem` 即可。）
3. ~~**我**：改代码（A–H 全部）~~ —— ✅ **已完成**（2026-12-12 · 第四十六版）
   实际改动见第三节 ① 的「✅ 实际落地清单」；守卫 `tests/unit/wechat-public-key-mode.test.cjs`
   16 项含 3 条反证，已注册进 `tests/run-all.sh`（共 87 步），本轮实跑 **16/16 全绿**。
4. **用户**：部署 → `pm2 restart compliance-saas --update-env`
   —— ✅ **已完成**（2026-12-12：第四十六版已打包部署上线，路由验证 36/36；
   第四十七版再次部署）
5. **我**：给真实 1 分下单冒烟命令（`sudo node /opt/compliance-saas/deploy/verify-wechat-pay.cjs`）
   —— ⚠️ **仍未做**（等第 4 步部署完）
6. **验证**：查单应答验签过 + 回调验签过 + 订阅开通 + 退款通知能收回权益
   —— ⚠️ **仍未做**（查单应答验签代码已就绪，但**还没有一次真实应答**可验 → 见第六节）

---

## 六、还没做的已知缺口

| 缺口 | 影响 | 备注 |
|---|---|---|
| **退款 cron 兜底扫描** | 退款通知没送达时, 用户退了钱但权益还留着 | ⚠️ **付款侧**的兜底已上线（`scripts/payment-reconcile.cjs`, 每 10 分钟一次 crontab）→ 回调丢了也能查单补开通。**退款侧**仍只有「微信主动推退款通知」这一条路, 没有主动查退款状态的兜底 —— 若要补, **不许在 `scripts/cleanup.cjs` 里复制一套金额判定**, 两份口径迟早对不上 |
| **cron 对账脚本不验微信应答签名** | 理论上的伪造风险（HTTPS 已挡大部分） | 应用侧**已验签**（`src/lib/wechat-pay.ts` 的 `queryWechatOrder`，失败即拒）；**cron 对账脚本 `scripts/payment-reconcile.cjs` 仍未验签**（有意为之：没有真实应答样本前不拿兜底链路冒险 —— 一旦验签逻辑在真实报文上有偏差，兜底会**整体静默失效**，用户付了钱永远不开通，且没有任何报错可见） |
| **JSAPI 需公众号 openid** | 只能做 PC 扫码（NATIVE） | 小程序端未接 |
| **平台证书轮换** | 公钥模式下**一般不需要管**（公钥有效期长得多） | 若将来切回证书模式才需处理 |

---

## 七、红线提醒

- **别重新申请商户 API 证书** —— 商户证书**只能下过一次**，重新申请会让现有私钥失效、必须重传服务器
- **别动「商户APIV2密钥」** —— 与 V3 无关
- **凭据一律不进交付包** —— `make-zip.cjs` 与 `scripts/pkg-fingerprint.cjs` **两边都要**排除 `certs/` 与 `*.pem`（只排一边 → 服务器上有证书 → 指纹永远对不上 → 部署末尾误报不匹配）
- **不确定的字符串不要填进 `.env`** —— 填错每次签名/解密都失败，且报错信息指向微信而不是本地
