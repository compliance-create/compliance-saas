# 微信支付接入 —— 挂起台账

> **状态**：⏸️ **挂起**（2026-11-27 用户决定：微信支付的问题先记录下来，放到一边，等指令再动）
> **最后更新**：2026-11-27
> **配套文档**：`docs/WECHAT_PAY_SETUP.md`（操作步骤）、`AGENTS.md` 第 58/90–94 条（规则）

本文件是**唯一**的「微信支付还差什么、差在哪儿、怎么补」的事实台账。
**不要**凭记忆或翻聊天记录判断进度 —— 以本文件 + 商户平台实际页面为准。

---

## 一、一句话现状

代码侧**全部就绪并已上线**（第十/十一版），缺的**只有商户平台上的外部材料**；
其中最新发现的硬阻塞是：**本商户号走「微信支付公钥」验签模式，而代码 3 处硬编码只认平台证书**。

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

## 三、还缺什么（3 项，1 项阻塞代码）

### ① ⚠️ 代码要改：必须同时支持「平台证书」和「微信支付公钥」

**这是本台账最重要的一条。**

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

**好消息：验签函数本身一行都不用改。** `crypto.createPublicKey()` 同时吃 X.509 证书和裸公钥 PEM，
现有 `verifyNotifySignature()` 直接就能验公钥。**卡点只在筛选那一行。**

**⚠️ 一个诚实的限制**：本地**证明不了**这份公钥就是微信那张 —— 对应的私钥在微信侧。
只能等**真实回调**或**查单应答**来了看验签过不过。这是唯一能确证的方式。

#### 精确改动清单

**A. `src/lib/wechat-pay.ts`**

| 位置 | 改什么 |
|---|---|
| `loadPlatformCerts()` L169 / L173 | 筛选条件加 `\|\| pem.includes('BEGIN PUBLIC KEY')` |
| `platformCertLocations()` L183–187 | 候选路径加 `./certs/wechatpay_public_key.pem`（env `WECHAT_PAY_PUBLIC_KEY_PATH`） |
| `loadPlatformCert()` L139–144 | 报错文案改成「平台证书 / 微信支付公钥未找到」，两条路径都提示 |
| `isPaymentConfigured()` L93 | `platformCertExists()` 语义放宽后自动生效；错误文案同步提到公钥 |

**B. `src/lib/wechat-notify.ts`**

| 位置 | 改什么 |
|---|---|
| `evaluateNotify()` L270–277 序列号比对 | 公钥模式下 `readCertSerial(公钥)` 返回 null → 现在**每条回调都会多一句「平台证书可能已轮换」的误导提示**。改成：公钥跳过证书序列号比对，改比 env 里的 `WECHAT_PAY_PUBLIC_KEY_ID`（**不配也能跑** —— 验签靠签名本身，不靠 serial 放行） |

**C. `src/lib/wechat-pay.ts` → `queryWechatOrder()` —— 新增「应答验签」（一个待补的安全缺口）**

现在直接 `await resp.json()`，**没验微信应答的签名**。
改法：先 `await resp.text()` 存原文 → 用 `Wechatpay-Signature` / `Wechatpay-Timestamp` / `Wechatpay-Nonce` 头验签 → 再 `JSON.parse`。

⚠ **风险**：写错会让查单全挂 → 兜底失效 → 用户付了钱不开通。**必须配守卫 + 实跑，不能只跑单测。**

**D–F. 三个部署脚本**

| 文件 | 改什么 |
|---|---|
| `deploy/check-wechat-certs.cjs` L94–115 | 放宽 `BEGIN CERTIFICATE`；公钥模式跳过序列号解析、改查「能被 `createPublicKey` 解析」；「平台证书 ≠ 商户证书」在公钥模式跳过 |
| `deploy/set-wechat-pay.sh` L142 / L148 / L245 | 硬性要求 `platform_cert.pem` → 改成「`platform_cert.pem` **或** `wechatpay_public_key.pem` 至少有一个」（现在缺一个就 `err` 退出、`.env` 一个字节都不写） |
| `deploy/verify-wechat-pay.cjs` L125 | 文件清单同理 |

**G. env / 模板 / 文档**

- 新增 `WECHAT_PAY_PUBLIC_KEY_ID`（**可选**，公钥 ID）
- `deploy/wechat-seed.env.example`、`docs/WECHAT_PAY_SETUP.md` 同步
- ⚠ `docs/WECHAT_PAY_SETUP.md` L25 / L271 写的「账户中心 → API安全 → **平台证书** 下载」对**本商户号不适用**（该入口不存在），要改成「微信支付公钥 → 管理公钥 → 下载公钥」

**H. 守卫（重点，防止再退化）**

⚠⚠ **现在的测试全绿是假象 —— 必须一起修**：

- `tests/unit/wechat-notify.test.cjs` 里那把「模拟平台证书」的密钥，
  实际生成方式就是 **SPKI 裸公钥**（`publicKeyEncoding: { type: 'spki', format: 'pem' }`）
  → `verifyNotifySignature` 的公钥路径**早就被测过、一直绿**。
- **但它绕过了 `loadPlatformCerts()`**，直接 `platformCerts: [wechatKeys.publicKey]` 塞进 `evaluateNotify`。
- 全仓库扫：`loadPlatformCerts` / `platformCertExists` / `platformCertLocations`
  **只有 2 个文件 10 处引用**（`src/lib/wechat-pay.ts` 8 + `notify/route.ts` 2），**`tests/` 零覆盖**。
- → 那行 `pem.includes('BEGIN CERTIFICATE')` **从来没被任何测试碰过**。
  公钥放上去 → 被丢掉 → 验签列表为空 → 回调一律 401，**而单测照样全绿**。

**要新增的守卫**：

1. **接线守卫**：把公钥 PEM 放进 `certs/` → `loadPlatformCerts()` 必须能收进来
   （这次要**直接覆盖真实筛选函数**，不再只测下游纯函数）
2. `tests/unit/wechat-notify.test.cjs` 加「公钥模式」用例组（签名对/错、公钥 ID 不匹配、坏文件）
3. `tests/deploy/set-wechat-pay.test.sh` 加「只给公钥、不给平台证书」用例
4. ⚠ **已知坑**：`tests/unit/payment-reconcile.test.cjs` 第 4 节接线守卫要读仓库源码，
   **不能复制到 `$OUT` 跑**（复制后 `__dirname` 变了，裸模块名解析不到）

### ② 缺 APIv3 密钥（32 位字母数字）—— **不是文件，是「设置」**

商户平台「账户中心 → API安全 → **解密回调 → APIv3密钥 → 未设置 → 【设置】**」

- 自己设 32 位字母数字（或用随机生成）
- ⚠ **提交后页面只显示这一次**，当场抄下来；关掉后商户平台**再也看不到**，只剩「已设置 + 修改日期」
- 忘了只能「修改」重设 → **服务器的 `.env` 必须同步改**，否则回调解不开
- 用途：回调解密（AES-256-GCM）+ 查单/退款接口加密
- ⚠ **不许用「商户APIV2密钥」代替** —— 那是老 APIv2 接口用的，与 V3 互不影响

### ③ 缺 AppID —— 不是文件，这个页面也没有

- 在**微信公众平台**（公众号 / 开放平台网站应用）→「基本配置」→ AppID（`wx` 开头）
- 或商户平台「产品中心 → AppID 授权管理」看已授权的
- 代码里强制要求（`isPaymentConfigured()` 检查 `WECHAT_MP_APP_ID`）
- ⚠ **AppID 必须绑到商户号 `1005562681`**，否则下单被拒（第 92 条：这类错只有真调一次接口才暴露）

### ④ 公钥 ID（可选，不阻塞）

「管理公钥」弹窗里会显示，形如 `PUB_KEY_ID_...`。
此前用户贴过 `PUB_KEY_ID_0111201142722026111700381957003400` —— **需去弹窗核对是不是这串**。

- 配了 → 能第一时间发现「微信换公钥了」
- 不配 → **也能跑**（验签靠签名本身，不靠 serial 放行）
- ⚠ **绝不能填进 `WECHAT_PAY_CERT_SERIAL`** —— 那个必须保持 40 位十六进制的
  `7F25A7D8ABA59B4DB5DE035DA2D116274CD098F7`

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
2. **用户**：上传三个证书到服务器
   ```bash
   ssh ubuntu@152.136.101.56 "mkdir -p /home/ubuntu/wechat-certs"
   scp "C:/Users/Administrator/.minimax-agent-cn/projects/_work/wechat-certs/apiclient_key.pem" "C:/Users/Administrator/.minimax-agent-cn/projects/_work/wechat-certs/apiclient_cert.pem" "C:/Users/Administrator/.minimax-agent-cn/projects/_work/wechat-certs/wechatpay_public_key.pem" ubuntu@152.136.101.56:/home/ubuntu/wechat-certs/
   ```
   > 现在传是安全的：`set-wechat-pay.sh` 缺 `platform_cert.pem` 会 `err` 退出、`.env` 一个字节都不写。
3. **我**：改代码（A–H 全部）→ `npx tsc --noEmit` → `bash tests/run-all.sh` → 重新打包 → 指纹往返 → 包抽查
4. **用户**：部署 → `pm2 restart compliance-saas --update-env`
5. **我**：给真实 1 分下单冒烟命令（`sudo node /opt/compliance-saas/deploy/verify-wechat-pay.cjs`）
6. **验证**：查单应答验签过 + 回调验签过 + 订阅开通 + 退款通知能收回权益

---

## 六、还没做的已知缺口

| 缺口 | 影响 | 备注 |
|---|---|---|
| **退款 cron 兜底扫描** | 用户付完就关页面、回调又没送达 → 订阅永远 PENDING | 现在靠「用户回访 billing 页时轮询触发查单」覆盖。若要补 cron，**不许在 `scripts/cleanup.cjs` 里复制一套金额判定** —— 两份口径迟早对不上 |
| **查单应答不验签** | 理论上的伪造风险（HTTPS 已挡大部分） | 见第三节 ①-C |
| **JSAPI 需公众号 openid** | 只能做 PC 扫码（NATIVE） | 小程序端未接 |
| **平台证书轮换** | 公钥模式下**不需要**（公钥有效期长得多） | 若将来切回证书模式才需处理 |

---

## 七、红线提醒

- **别重新申请商户 API 证书** —— 商户证书**只能下过一次**，重新申请会让现有私钥失效、必须重传服务器
- **别动「商户APIV2密钥」** —— 与 V3 无关
- **凭据一律不进交付包** —— `make-zip.cjs` 与 `scripts/pkg-fingerprint.cjs` **两边都要**排除 `certs/` 与 `*.pem`（只排一边 → 服务器上有证书 → 指纹永远对不上 → 部署末尾误报不匹配）
- **不确定的字符串不要填进 `.env`** —— 填错每次签名/解密都失败，且报错信息指向微信而不是本地
