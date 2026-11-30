# 微信支付 V3 接入操作手册(从 mock 切到生产)

> 适用: 微信支付商户认证已完成、API 证书已签发, 需要把 SaaS 从开发模式切到真实收款。
>
> 状态(2026-11-21): 代码侧已就绪, **还差商户凭据**。见文末「还缺什么」。
>
> ⚠ 凭据配错时,「文件都在、格式都对」**不等于**「能下单」—— 私钥与序列号不匹配、
> AppID 没绑商户号、回调 URL 没备案, 这三种都**只有真调一次微信接口才会暴露**。
> 所以配完必须跑第 2.5 步的**真实下单冒烟**。

## 0. 前置准备

- ✅ 微信支付**商户号**(MCH_ID): 10 位数字
- ✅ 商户认证已通过, **API 证书已签发**(序列号 40 位十六进制)
- ⚠ 微信公众号 / 网站应用 **AppID**(用于 NATIVE 下单时填 appid, 必需)
- ✅ 已通过域名备案(必须 HTTPS)
- ✅ 域名已解析到服务器 `152.136.101.56`, nginx 配好证书

## 1. 三个证书文件: 最容易搞混的地方

| 文件 | 是什么 | 从哪来 | 用途 |
|---|---|---|---|
| `apiclient_key.pem` | **你的**商户私钥 | 申请 API 证书时下载(只能下过一次!) | 给**请求**签名 |
| `apiclient_cert.pem` | 你的商户证书 | 同上 | 里面的序列号 = `WECHAT_PAY_CERT_SERIAL` |
| `platform_cert.pem` | **微信支付平台**的证书 | 账户中心 → API安全 → 平台证书 | 给**回调**验签 |

⚠ 拿商户证书去验回调的签名 → **永远验不过** → 用户付了钱订阅开不了通。
⚠ 私钥**绝不进交付包**(打包脚本已排除 `certs/` 与 `*.pem`), 由用户单独上传到服务器。

## 2. 配置步骤(真实操作顺序)

### 2.1 把证书和凭据传到服务器

```bash
# 在你自己的电脑上, 把三个证书传到服务器
scp apiclient_key.pem apiclient_cert.pem platform_cert.pem ubuntu@152.136.101.56:/home/ubuntu/wechat-certs/
```

### 2.2 写凭据种子文件

```bash
ssh ubuntu@152.136.101.56
cp /opt/compliance-saas/deploy/wechat-seed.env.example /home/ubuntu/wechat-seed.env
nano /home/ubuntu/wechat-seed.env      # 填 5 个值, 模板里每项都写了从哪取
```

### 2.3 跑配置脚本

```bash
sudo bash /opt/compliance-saas/deploy/set-wechat-pay.sh \
  --seed /home/ubuntu/wechat-seed.env \
  --certs /home/ubuntu/wechat-certs
```

脚本做了什么:
1. 校验 5 个值的格式(商户号纯数字 / APIv3 密钥 32 位 / 序列号 40 位十六进制 / AppID 以 wx 开头 / 回调 URL 是 https)
2. 把三个证书放进 `/opt/compliance-saas/certs/`(目录 700, 文件 600)
3. 用 `deploy/check-wechat-certs.cjs` **真实验证**证书:
   - 私钥能不能被解析
   - 证书里的序列号跟你填的序列号**是不是一致**(抄错了这一步就拦住)
   - 平台证书和商户证书**是不是同一张**(搞混了也拦住)
4. 把 5 个值写进 `.env` **和** secrets 备份, 写完逐字节回读比对
5. **删掉一次性种子文件**(明文密钥不在服务器上多躺)

失败时 `.env` 一个字节都不会动, 种子文件也留着(改好再来一次)。

### 2.4 重启

```bash
cd /opt/compliance-saas && pm2 restart compliance-saas --update-env
```

### 2.5 真实下单冒烟(必做, 别跳)

```bash
# ① 先只自检, 不联网(配置/证书/序列号对不对)
sudo node /opt/compliance-saas/deploy/verify-wechat-pay.cjs --dry-run

# ② 真下单 1 分, 然后立刻关单(不留待支付订单)
sudo node /opt/compliance-saas/deploy/verify-wechat-pay.cjs
```

第②步成功 = 商户号 / 私钥 / 序列号 / AppID / 回调 URL / 域名备案**全部打通**。
失败时脚本会把**微信返回的原始错误码和原文**打出来, 并给出对照表:

| 错误码 | 意思 |
|---|---|
| `SIGN_ERROR` | 私钥与序列号不匹配, 或 `.env` 里序列号抄错了 |
| `NO_AUTH` | 商户号没开通 Native 支付权限, 或该 AppID 没绑到这个商户号 |
| `RULELIMIT` | 商户号与该 AppID 未绑定 → 产品中心 → AppID 账号管理 |
| `PARAM_ERROR` | notify_url 的域名没在商户平台备案, 或金额/订单号格式不对 |
| `ORDERPAID` | 这单真的被付了(所以关不掉) |

⚠ 错误码对照表**只列确定的**, 遇到表里没有的原样打印, 不瞎猜。

**想用手机扫码验证整条链路(付款 → 回调 → 开通)**:

```bash
sudo node /opt/compliance-saas/deploy/verify-wechat-pay.cjs --keep
```

`--keep` = 下单后**不关单**, 脚本会打印 `code_url`, 用手机微信扫那 1 分钱的码,
付款后看 `pm2 logs compliance-saas` 里有没有 `[wechat-notify]` 的开通日志。
⚠ 这会留下一笔真实的待支付订单, **验完请在商户平台手动关掉**。

## 3. 商户平台还要做三件事(代码管不了)

1. **产品中心 → 开发配置 → 支付配置**: 支付回调URL 填
   `https://zqzxfsbd.cn/api/wechat/pay/notify`
2. **产品中心 → 退款管理 → 退款结果通知地址**: 填**同一个**地址
   `https://zqzxfsbd.cn/api/wechat/pay/notify`
   ⚠ 不填的话退款通知我们收不到 → 用户退钱了权益还留着 → 白送年包。
   (这两处是**两个不同的设置**, 很容易只配了第一个。)
3. **账户中心 → API安全 → 预留信息**: 填手机号和邮箱
   (不填的话结算/退款通知发不到你手上)

## 4. 回调是怎么验的(2026-11-17 补全)

⚠ 此前 `src/app/api/wechat/pay/notify/route.ts` 里的**验签整段是注释掉的**, 只做了解密就开通订阅。现在按微信官方规范补全, 四道闸门**全部失败即拒**:

| 顺序 | 检查 | 不通过会怎样 |
|---|---|---|
| 1 | 三个签名头齐全(`Wechatpay-Signature/-Timestamp/-Nonce`) | 401, 不开通 |
| 2 | 时间戳在 5 分钟内(防重放) | 401, 不开通 |
| 3 | 用**平台证书**验签(RSA-SHA256) | 401, 不开通 |
| 4 | 解密(AES-256-GCM, APIv3 密钥) | 400, 不开通 |
| 5 | 金额必须等于下单时写进库的 `paidAmountCents` | 400, 不开通 |
| 6 | **事件类型分流**(交易 / 退款 / 忽略) | 退款走退款分支; 不认识的事件类型 → 什么都不做 |

补充说明:
- 平台证书支持**多张并存**(`certs/platform_cert/*.pem`): 微信平台证书会轮换, 只留一张的话微信一切换证书, 验签就全挂 → 用户付了钱订阅开不了通。
- 下单前就会检查「平台证书在不在」(`isPaymentConfigured`), 少了它直接 503 挡住, **不收收了钱再出问题**。
- 回调日志在 `pm2 logs` 里, 拒了会打印原因(`[wechat-notify] 回调被拒: ...`)。
- 测试: `tests/unit/wechat-notify.test.cjs`(含四组反证: 证明"只查头在不在""只解密不验签""不比金额"这三种偷懒写法**确实会放行伪造请求**, 以及"只看 out_trade_no"**确实会把退款通知当成支付通知**)。

## 5. 用户付款后的流程

1. 用户在 `/dashboard/billing` 点「立即支付」→ `POST /api/billing/subscribe`
2. 服务端创建 PENDING 订阅, 下单拿到 `code_url`
3. 前端把 `code_url` 渲染成**二维码图片**(SVG, `src/components/modules/PaymentQrCode.tsx`)
   ⚠ 此前前端只把 `code_url` **原文**打出来 —— 用户没法扫, 等于收不到钱。
   二维码由 `src/lib/qr.ts` 生成(零依赖自写编码器, 黄金向量 + 独立解码器双重验证过)
4. 用户微信扫码付款 → 微信回调 `/api/wechat/pay/notify` → 验签通过后开通订阅
5. 前端每 3 秒查一次 `/api/billing/status`, 订阅变 ACTIVE 就自动刷新页面
   (不轮询的话用户付完钱看到的还是"待支付", 会以为没付上 → 重复下单或找客服退款)

### 5.1 主动查单兜底(2026-11-21 补)

⚠ **微信的回调不是 100% 送达的。** 中间任何一环出问题(nginx 抖动、服务器正好在
重启、微信重试耗尽), 用户就**付了钱但订阅永远停在 PENDING** —— 前端每 3 秒轮询,
一直看到「待支付」→ 重复下单(付两次钱)或直接找客服退款。

所以 `/api/billing/status` 在返回状态之前, 会**顺便问一次微信**:「这笔单到底付了没?」
(微信官方推荐的「主动查单」补偿手段)。

| 环节 | 规则 |
|---|---|
| 查单门槛 | 下单满 **10 秒**才查(先给回调留送达时间) |
| 节流 | 同一笔单两次查询之间隔 **10 秒**(前端 3 秒轮询一次, 不节流 = 每分钟 20 次打微信) |
| 只查哪一笔 | 同一用户只查**最近的一笔**待支付单(重试下单会留历史单, 查它们纯浪费配额) |
| 开通条件 | 微信说 `trade_state=SUCCESS` **且**金额等于库里记的 `paidAmountCents` |
| 金额对不上 | **不开通**, 日志打 error 级等人看(和回调一个口径) |
| 微信接口报错 | **吞掉**, 不影响轮询接口本身(微信抖一下不该让用户的页面报错) |
| mock 模式 | 不查(mock 的查单结果是假的) |

判定逻辑在 `src/lib/payment-reconcile.ts`(纯逻辑, 有单测, 37 项含六组反证)。

⚠ **还没做的**: cron 兜底扫描(用户付完就关掉页面、回调又没送达的情况)。
现在靠「用户回访 billing 页时轮询会触发查单」覆盖。若要彻底覆盖,
应在 `scripts/cleanup.cjs` 那条 30 分钟的 cron 里加一个对账步骤 ——
但**不能在那里复制一套金额判定逻辑**, 两份口径迟早会对不上。

## 6. 三种支付场景

| 场景 | 接口 | 状态 |
|---|---|---|
| PC 网站扫码(NATIVE) | `POST /api/billing/subscribe` | ✅ 已上线, 出二维码 |
| 公众号 JSAPI | `POST /api/billing/wechat-jsapi` | ⚠ 路由在, 需要 openid(公众号 H5 内打开) |
| 小程序 | 同 JSAPI, 换 `WECHAT_MINI_APP_ID` | ⚠ 未接小程序端 |

## 7. 退款(2026-11-21 补完回调处理)

### 7.1 之前的问题(已修)

⚠ **退款结果通知会被当成支付通知**。

微信的退款结果通知**打的是同一个 notify 地址**, 而且解密后的 resource 里
**同样带 `out_trade_no` / `transaction_id`** —— 只看「有没有 out_trade_no」
根本分不出是支付还是退款。之前 `wechat-notify.ts` 正好只判 `out_trade_no`,
于是退款通知走进了「开通订阅」那条路 → **用户退了钱, 平台反而给他续期/开通**。

现在按信封的 `event_type` 分流(载荷里带退款专属字段时也判成退款, 双保险):

| 事件 | 判定 | 处理 |
|---|---|---|
| `event_type=TRANSACTION.*` 且 `trade_state=SUCCESS` | `transaction` | 验金额 → 开通订阅 |
| `event_type=REFUND.*`(或载荷带 `out_refund_no`/`refund_id`/`refund_status`) | `refund` | 记账 → 判定要不要收回权益 |
| 其他事件类型 | `ignored` | 确认收到, 什么都不做(fail closed) |
| 缺头 / 时间戳过期 / 验签不过 / 解不开 | 拒绝(`ok:false` + 原因) | 401, 什么都不做 |

### 7.2 现在的退款处理规则

判定逻辑在 `src/lib/subscription-refund.ts`(纯逻辑, 有单测):

| 情况 | 动作 |
|---|---|
| 退款状态 `SUCCESS`, **累计**退款额 ≥ 实付额 | **收回权益**: 订阅置 `CANCELLED`(权益判定是 `status='ACTIVE' AND expiresAt>now`, 置 CANCELLED 一次性全收) |
| 退款状态 `SUCCESS`, 累计退款额 < 实付额(**部分退款**) | **权益不动**, 只记账 + 日志打 error 级警告等人处理 |
| 退款状态 `ABNORMAL` / `CLOSED` / `CHANGE`(钱没退回来) | **权益一个字都不动** |
| 订单金额缺失 / 找不到订单 | 什么都不动, 并**回 FAIL 让微信重试**(不能静默吞掉) |

⚠ **为什么部分退款不自动降档**: 权益是按档位给的(¥399 / ¥3000 / ¥5000 三档,
模块数量不同)。退了一部分该退到哪一档是**商业决定**, 代码不猜 —— 不猜就不会错给。

⚠ **幂等**: 每笔退款记一行在 `Refund` 表, `outRefundNo` 唯一 → 微信重复投递插不进来,
累计退款额不会被算重。累计额**直接从这张表求和**得到(不另存字段, 避免两份数据源对不上)。

### 7.3 商户平台要配的退款通知地址

**产品中心 → 退款管理 → 退款结果通知地址** 填同一个地址:
`https://zqzxfsbd.cn/api/wechat/pay/notify`

不填的话微信的退款结果通知发不到我们这边 → 平台不知道用户退过款 → 权益收不回来。
(商户平台的「支付配置」里的回调地址只管支付通知, 退款通知是另一处设置。)

### 7.4 相关代码位置

| 文件 | 作用 |
|---|---|
| `src/lib/wechat-notify.ts` | 事件类型分流(交易 / 退款 / 忽略) |
| `src/lib/subscription-refund.ts` | 退款 → 权益处置的纯逻辑判定(全退/部分退/未成功) |
| `src/app/api/wechat/pay/notify/route.ts` | 退款分支: 记账 → 求累计 → 收回权益 |
| `prisma/schema.prisma` | `model Refund`(`outRefundNo` 唯一 = 幂等键) |
| `tests/unit/subscription-refund.test.cjs` | 退款策略单测(含 4 组反证) |
| `deploy/verify-wechat-pay.cjs` | 真实下单冒烟(1 分 + 立刻关单; `--keep` 可用手机扫 1 分验证整条链路) |

## 8. 常见错误

| 现象 | 原因 | 怎么办 |
|---|---|---|
| 下单返回 503 | 支付通道没配齐 | 跑 `set-wechat-pay.sh`, 看它打印的"通道就绪状态" |
| 回调一直 401 验签失败 | 平台证书缺失/错配/已轮换 | 重新下载 `platform_cert.pem`; 旧证书别删, 一起放进 `certs/platform_cert/` |
| 回调 400 金额对不上 | 库里 `paidAmountCents` 与回调金额不等 | 看日志里的两个金额; 别手改库 |
| 用户扫不出二维码 | `code_url` 太长(>213 字节) | 正常不会发生; 页面会给出提示和客服联系方式 |
| 部署后支付突然 503 | 证书被部署搬走了 | 已修: `deploy.sh` 现在会暂存并还原 `certs/`; 若仍出现, 检查 `/opt/.compliance-saas.certs` |

## 9. 代码位置

| 文件 | 作用 |
|---|---|
| `src/lib/wechat-notify.ts` | 回调校验纯逻辑(验签/时间戳/解密/金额比对/**事件类型分流**), 单测直接覆盖 |
| `src/lib/subscription-refund.ts` | 退款 → 权益处置的纯逻辑(全退收回/部分退不动/累计口径) |
| `src/lib/wechat-pay.ts` | 下单/查单/关单/退款 + 平台证书加载 |
| `src/lib/qr.ts` | 零依赖二维码编码器 |
| `src/components/modules/PaymentQrCode.tsx` | 二维码 SVG 渲染 |
| `src/components/modules/SubscribeButton.tsx` | 支付按钮 + 支付后轮询 |
| `src/app/api/billing/subscribe/route.ts` | NATIVE 下单 |
| `src/app/api/billing/status/route.ts` | 订阅状态查询(轮询用) |
| `src/app/api/wechat/pay/notify/route.ts` | 支付回调(验签+解密+开通)+ **退款回调(记账+收回权益)** |
| `deploy/set-wechat-pay.sh` | 凭据落盘 + 证书放位 + 自检 |
| `deploy/check-wechat-certs.cjs` | 证书自检(序列号/搞混检查) |
| `deploy/verify-wechat-pay.cjs` | **真实下单冒烟**: `--dry-run` 只自检 / 默认下单 1 分+立刻关单 / `--keep` 不关单(可手机扫码验全链路) |

## 10. 还缺什么(切真实收款前必须补齐)

| # | 缺什么 | 从哪取 | 备注 |
|---|---|---|---|
| 1 | 商户号 MCH_ID | 账户中心 → 商户信息 | 10 位数字 |
| 2 | APIv3 密钥 | 账户中心 → API安全 → 设置APIv3密钥 | 32 位字母数字, **只设一次, 忘了就找不回来** |
| 3 | `apiclient_key.pem` + `apiclient_cert.pem` | 申请 API 证书时下载 | **只能下过一次**, 没下过要重新申请 |
| 4 | `platform_cert.pem` | 账户中心 → API安全 → 平台证书 | 平台证书, 不是商户证书 |
| 5 | 公众号/网站应用 AppID | 微信公众平台 → 基本信息 | `wx` 开头, 代码里强制要求 |
| 6 | 支付回调URL | 商户平台 → 支付配置 | `https://zqzxfsbd.cn/api/wechat/pay/notify` |
| 7 | 预留信息(手机号+邮箱) | 账户中心 → API安全 | 不填收不到结算/退款通知 |
| 8 | 退款结果通知地址 | 产品中心 → 退款管理 | 与支付回调**同一个**地址; 不填 = 用户退钱后权益收不回来 |

## 11. 平台证书轮换怎么办

微信支付平台证书有效期一般 1 年, 到期前微信会签发新证书, **新旧会并存一段时间**。

- 换证书时: 把新的 `platform_cert.pem` 放成 `certs/platform_cert/新证书.pem`, **旧的别删**
- 代码会逐张试, 命中哪张算哪张
- 只在 `certs/platform_cert.pem` 留一张的话, 微信一切换证书, 验签就全挂 → 付了钱开不了通

---

📌 切完真实收款后, 用 `bash deploy/verify-routes.sh`(带 `VERIFY_BASE_URL=https://zqzxfsbd.cn`)验一遍:
回调路由应返回 405(说明路由在)、支付状态接口应返回 401(说明鉴权在)。
