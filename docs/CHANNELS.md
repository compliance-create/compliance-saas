# 渠道链接规范

> 这份文档是**运营投放的操作手册**。
>
> - 唯一数据源：`src/lib/channels.json`（TS 侧 `src/lib/channels.ts`、脚本 `scripts/gen-channel-links.cjs` 都读这一份，不会各写各的）
> - 生成链接：`node scripts/gen-channel-links.cjs`
> - 站内埋点：`src/lib/track-client.ts` 捕获 utm 参数 → 写 cookie → 上报 `/api/track` → 落库 `TrackEvent` 表

---

## 1. UTM 参数规范

站内埋点只认三个参数：**`utm_source`** / **`utm_medium`** / **`utm_campaign`**。

### 1.1 三个参数分别管什么

| 参数 | 含义 | 取值来源 | 必填 | 格式要求 |
| --- | --- | --- | --- | --- |
| `utm_source` | 渠道标识（报表「来源归因」段那一列） | `channels.json` 的 `id` | 是 | `^[a-z0-9_]+$` |
| `utm_medium` | 渠道大类（决定按什么维度汇总） | `channels.json` 的 `medium` | 是 | 只允许 6 个固定值，见 1.3 |
| `utm_campaign` | 这一次投放属于哪一波 | `channels.json` 的 `campaign` | 是 | `^\d{4}q[1-4]_[a-z0-9_]+$` |

三个参数缺一不可：只带 `utm_source` 的话，报表里来源能认出来，但按渠道类型、按投放波次统计的两张表都是空的。

### 1.2 `utm_source` 取值规则

- **只能用小写英文字母、数字、下划线**（`^[a-z0-9_]+$`）。不能有中文、空格、连字符、大写。
  - 对：`wechat_moments`、`baidu_cpc`、`partner_hr`
  - 错：`微信朋友圈`、`wechat moments`、`WeChat_Moments`、`wechat-moments`
- **一个渠道一个 id，终身不变**。渠道下线了 id 也不要回收给别的渠道用，否则老链接会被算到新渠道头上。
- 完整清单见 [第 2 节](#2-渠道清单)。后台看板用 `KNOWN_UTM_SOURCES`（`src/lib/channels.ts` 导出）识别「已知渠道来源」；不在名单里的来源会单独归成「野来源」，说明链接是手拼的或外部乱写的。

### 1.3 `utm_medium` 取值（只有 6 个，不许自创）

| medium | 含义 | 本站的典型渠道 |
| --- | --- | --- |
| `social` | 社交平台投放（私域 + 信息流） | 微信朋友圈、微信群、微信视频号、抖音 |
| `content` | 内容与自有流量 | 公众号文章、小红书、知乎、官网直达 |
| `cpc` | 付费竞价 | 百度搜索推广 |
| `seo` | 搜索引擎自然排名 | 搜索引擎自然流量 |
| `partner` | 渠道合作与转介绍 | 老客户转介绍、代账/财税机构、HR 服务商、孵化器 |
| `offline` | 线下场景 | 活动扫码 |

> 官网直达（`site_direct`）记成 `content`：它没有推广动作，本质是**自有流量**。用 `content` 是为了能和付费流量（`cpc`）在报表里分开看；不要因为「直达」两个字就自造一个 `direct`。

### 1.4 `utm_campaign` 取值

| campaign | 含义 | 使用范围 |
| --- | --- | --- |
| `2026q4_launch` | 本季度主推的一波投放 | 所有主动投放的渠道（社交、内容、竞价、线下、合作） |
| `2026q4_evergreen` | 常青渠道（没有推广动作，随时都在跑） | 搜索引擎自然流量、官网直达、老客户转介绍 |

规则：

- **一个渠道一个 campaign，季度内不许改。** 详见 [第 4 节](#4-归因口径首次来源优先)。
- 换季度时**全站统一换一次**（`2026q4_launch` → `2027q1_launch`），不要只给某个渠道单独换。
- 新增一波推广（比如春节活动）时才允许出现新的 campaign 值，格式仍然是 `\d{4}q[1-4]_小写下划线`。

### 1.5 编码铁律：参数**只编码一次**

链接里的 utm 值必须**原样可读**：`utm_source=wechat_moments`，不是 `utm_source=wechat%5Fmoments`，更不是 `utm_source=wechat%255Fmoments`。

- 正确做法：每个值**单独** `encodeURIComponent` 一次，然后直接用 `&` 拼起来。
- 错误做法：把拼好的整串 query 再 `encodeURIComponent` 一次 —— 那是编码两次。
  后果是埋点解出来的来源变成 `%25xx` 这种半成品，**归因静默失效**：事件照发，但 `source` 全是 `null`，报表上看不出任何异常，只是「怎么一个来源都没有」。

这个坑项目里已经踩过一次（cookie 双重编码），所以：**链接一律用脚本生成，不要手拼、不要手改。**

---

## 2. 渠道清单

> 下表 = `node scripts/gen-channel-links.cjs --md` 的输出，和脚本永远一致（单测会逐条比对，对不上直接变红）。
>
> 改渠道请改 `src/lib/channels.json`，**不要**改脚本、也不要在本文档里手改表格。

| 渠道名 | utm_source | utm_medium | utm_campaign | 落地页 | 完整链接 |
| --- | --- | --- | --- | --- | --- |
| 微信朋友圈 | wechat_moments | social | 2026q4_launch | / | https://zqzxfsbd.cn/?utm_source=wechat_moments&utm_medium=social&utm_campaign=2026q4_launch |
| 微信群 | wechat_group | social | 2026q4_launch | /method | https://zqzxfsbd.cn/method?utm_source=wechat_group&utm_medium=social&utm_campaign=2026q4_launch |
| 微信视频号 | wechat_channels | social | 2026q4_launch | / | https://zqzxfsbd.cn/?utm_source=wechat_channels&utm_medium=social&utm_campaign=2026q4_launch |
| 公众号文章 | wechat_official | content | 2026q4_launch | /method | https://zqzxfsbd.cn/method?utm_source=wechat_official&utm_medium=content&utm_campaign=2026q4_launch |
| 小红书 | xiaohongshu | content | 2026q4_launch | / | https://zqzxfsbd.cn/?utm_source=xiaohongshu&utm_medium=content&utm_campaign=2026q4_launch |
| 抖音 | douyin | social | 2026q4_launch | / | https://zqzxfsbd.cn/?utm_source=douyin&utm_medium=social&utm_campaign=2026q4_launch |
| 知乎 | zhihu | content | 2026q4_launch | /partner-check | https://zqzxfsbd.cn/partner-check?utm_source=zhihu&utm_medium=content&utm_campaign=2026q4_launch |
| 百度搜索推广 | baidu_cpc | cpc | 2026q4_launch | / | https://zqzxfsbd.cn/?utm_source=baidu_cpc&utm_medium=cpc&utm_campaign=2026q4_launch |
| 搜索引擎自然流量 | seo_organic | seo | 2026q4_evergreen | / | https://zqzxfsbd.cn/?utm_source=seo_organic&utm_medium=seo&utm_campaign=2026q4_evergreen |
| 官网直达 | site_direct | content | 2026q4_evergreen | / | https://zqzxfsbd.cn/?utm_source=site_direct&utm_medium=content&utm_campaign=2026q4_evergreen |
| 老客户转介绍 | referral | partner | 2026q4_evergreen | /pricing | https://zqzxfsbd.cn/pricing?utm_source=referral&utm_medium=partner&utm_campaign=2026q4_evergreen |
| 代账/财税机构代理合作 | partner_accounting | partner | 2026q4_launch | /method | https://zqzxfsbd.cn/method?utm_source=partner_accounting&utm_medium=partner&utm_campaign=2026q4_launch |
| HR 服务商合作 | partner_hr | partner | 2026q4_launch | /method | https://zqzxfsbd.cn/method?utm_source=partner_hr&utm_medium=partner&utm_campaign=2026q4_launch |
| 孵化器/创业园区 | partner_incubator | partner | 2026q4_launch | /method | https://zqzxfsbd.cn/method?utm_source=partner_incubator&utm_medium=partner&utm_campaign=2026q4_launch |
| 活动扫码(线下) | offline_event | offline | 2026q4_launch | /register | https://zqzxfsbd.cn/register?utm_source=offline_event&utm_medium=offline&utm_campaign=2026q4_launch |
| 落地页测试 | lp_test | content | 2026q4_launch | /pricing | https://zqzxfsbd.cn/pricing?utm_source=lp_test&utm_medium=content&utm_campaign=2026q4_launch |
| 行业方案总览 | lp_industry | content | 2026q4_launch | /industries | https://zqzxfsbd.cn/industries?utm_source=lp_industry&utm_medium=content&utm_campaign=2026q4_launch |
| 餐饮门店行业页 | lp_industry_catering | content | 2026q4_launch | /industries/catering | https://zqzxfsbd.cn/industries/catering?utm_source=lp_industry_catering&utm_medium=content&utm_campaign=2026q4_launch |
| 商贸零售行业页 | lp_industry_retail | content | 2026q4_launch | /industries/retail | https://zqzxfsbd.cn/industries/retail?utm_source=lp_industry_retail&utm_medium=content&utm_campaign=2026q4_launch |
| 专业服务行业页 | lp_industry_service | content | 2026q4_launch | /industries/service | https://zqzxfsbd.cn/industries/service?utm_source=lp_industry_service&utm_medium=content&utm_campaign=2026q4_launch |
| 科技互联网行业页 | lp_industry_tech | content | 2026q4_launch | /industries/tech | https://zqzxfsbd.cn/industries/tech?utm_source=lp_industry_tech&utm_medium=content&utm_campaign=2026q4_launch |
| 建筑劳务行业页 | lp_industry_construction | content | 2026q4_launch | /industries/construction | https://zqzxfsbd.cn/industries/construction?utm_source=lp_industry_construction&utm_medium=content&utm_campaign=2026q4_launch |
| 制造加工行业页 | lp_industry_manufacturing | content | 2026q4_launch | /industries/manufacturing | https://zqzxfsbd.cn/industries/manufacturing?utm_source=lp_industry_manufacturing&utm_medium=content&utm_campaign=2026q4_launch |
| 典型场景页 | lp_case | content | 2026q4_launch | /cases | https://zqzxfsbd.cn/cases?utm_source=lp_case&utm_medium=content&utm_campaign=2026q4_launch |
| 对方背景核查工具 | partner_check | content | 2026q4_launch | /partner-check | https://zqzxfsbd.cn/partner-check?utm_source=partner_check&utm_medium=content&utm_campaign=2026q4_launch |

### 2.1 每个渠道的负责人和投放说明

| utm_source | 负责人 | 投放说明 |
| --- | --- | --- |
| `wechat_moments` | 运营 | 朋友圈信息流投放，图文主打劳动合规自查和合同审核两个刚需场景 |
| `wechat_group` | 运营 | 客户群和同行群内答疑，先给方法论建立专业信任再引导开用 |
| `wechat_channels` | 运营 | 短视频挂链接，评论区答疑之后引导注册试用 |
| `wechat_official` | 运营 | 公众号长文讲清行业方法论，落地到方法论页继续深入 |
| `xiaohongshu` | 运营 | 小红书避坑和测评笔记，站内引导看懂模块能力 |
| `douyin` | 运营 | 抖音短视频挂链接，冷流量先讲清楚产品到底是什么 |
| `zhihu` | 运营 | 知乎回答聚焦怎么核查合作方资质，落地到对方背景核查工具 |
| `baidu_cpc` | 运营 | 百度 SEM 按劳动合规和合同审核关键词付费投放，词包统一用这一条链接 |
| `seo_organic` | 运营 | 百度和微信搜一搜等自然排名流量，常青渠道，季度内不改链接 |
| `site_direct` | 运营 | 用户直接输域名或从收藏夹进入，属于自有流量，用它和付费流量分开记账 |
| `referral` | 创始人 | 老客户推荐熟人，对方先看价格和试用门槛再决定要不要注册 |
| `partner_accounting` | 渠道合作 | 代账和财税机构代理代运营，落地到公开的方法论页(不用登录)，对方先看专业度再推给自己的客户 |
| `partner_hr` | 渠道合作 | HR 服务商按人头分成，落地到公开的方法论页(不用登录)，对方先看方法论和产品能力再谈合作 |
| `partner_incubator` | 渠道合作 | 园区和孵化器批量推荐入驻企业，落地到公开的方法论页(不用登录)，对方先看方法论再统一分发链接 |
| `offline_event` | 运营 | 线下沙龙和展会现场物料二维码，现场扫码直接开用 |
| `lp_test` | 运营 | 内部做落地页和话术对比测试的固定入口，不对外投放 |
| `lp_industry` | 运营 | 投放时只说「按行业看合规清单」但不确定具体行业时用这条，落到行业总览页 |
| `lp_industry_catering` | 运营 | 餐饮方向的内容投放专用；每个行业单独一条链接，才看得出哪个行业真带来注册 |
| `lp_industry_retail` | 运营 | 商贸零售方向的内容投放专用 |
| `lp_industry_service` | 运营 | 财税/法律/设计工作室这类小所方向的内容投放专用 |
| `lp_industry_tech` | 运营 | 科技互联网方向的内容投放专用 |
| `lp_industry_construction` | 运营 | 建筑劳务方向的内容投放专用 |
| `lp_industry_manufacturing` | 运营 | 制造加工方向的内容投放专用 |
| `lp_case` | 运营 | 讲具体场景（加班费/社保基数/货款证据链）的内容投放专用 |
| `partner_check` | 运营 | 免费工具页，本身不收费，用来做拉新钩子 |

---

## 3. 落地页选择建议

### 3.1 落地页白名单

渠道的 `landing` **只能**是下面这些路径（在 `src/lib/channels.ts` 的 `LANDING_PATHS` 里登记）：

| 路径 | 状态 | 说明 |
| --- | --- | --- |
| `/` | ✅ 已上线 | 首页，产品全貌 |
| `/pricing` | ✅ 已上线 | 定价与套餐 |
| `/method` | ✅ 已上线 | 行业方法论 |
| `/cases` | ✅ 已上线 | 典型合规场景（**不是**真实客户案例，页面顶部有免责说明） |
| `/about` | ✅ 已上线 | 关于我们（团队与资质） |
| `/register` | ✅ 已上线 | 注册页 |
| `/partner-check` | ✅ 已上线 | 对方背景核查工具（免费拉新钩子） |
| `/industries` | ✅ 已上线 | 行业方案总览 |
| `/industries/catering` | ✅ 已上线 | 餐饮门店行业页 |
| `/industries/retail` | ✅ 已上线 | 商贸零售行业页 |
| `/industries/service` | ✅ 已上线 | 专业服务行业页 |
| `/industries/tech` | ✅ 已上线 | 科技互联网行业页 |
| `/industries/construction` | ✅ 已上线 | 建筑劳务行业页 |
| `/industries/manufacturing` | ✅ 已上线 | 制造加工行业页 |

> 2026-11-15 更正：老页面「对方背景核查」原来占着 `/cases`，和新的「典型合规场景」页撞路由
> （两个页面解析到同一个路径会让 `next build` 直接失败）。已把对方背景核查挪到 `/partner-check`，
> `/cases` 留给典型场景页 —— 后者对获客和 SEO 更有价值。
>
> 新增落地页的顺序：先把页面做出来 → 在 `LANDING_PATHS` 登记 → 再写进 `channels.json`。
> 顺序反了就会出现「投放出去点进去是 404」，既浪费投放费又拿不到数据。

### 3.2 哪个渠道配哪个落地页，为什么

| 落地页 | 适合谁 | 为什么 |
| --- | --- | --- |
| `/` | 冷流量、泛人设渠道：微信朋友圈、微信视频号、小红书、抖音、百度搜索推广、搜索引擎自然流量、官网直达 | 这类流量还不知道产品是干什么的，先给全貌（三个模块 + 能解决什么问题），让人自己往下找入口 |
| `/method` | 内容型渠道：微信群、公众号文章、知乎（长文承接） | 已经读过内容、认可专业度，这时候给方法论细节能建立信任，再引导开用 |
| `/cases` | 有明确工具诉求的渠道：知乎（核查合作方资质）、百度搜索推广命中「企业背景查询」类词 | 用户要的就是「查对方靠不靠谱」这个动作，直接给工具，别让他再找 |
| `/pricing` | 已经在比价的人：老客户转介绍、落地页测试 | 转介绍场景对方最关心「多少钱、要不要花钱」，价格页直接回答；落地页测试也用价格页做对照组 |
| `/about` | 合作方渠道：代账/财税机构、HR 服务商、孵化器/园区 | 合作方先看的是「这家公司靠不靠谱、能不能长期合作」，团队和资质先过一遍，他才愿意推给自己的客户 |
| `/register` | 高热度流量：活动扫码（线下） | 现场扫码的人已经听完全程介绍，再让他看一遍首页是浪费，直接开用 |

**一条通用原则：冷流量别直给注册页，热流量别再讲一遍产品。** 落地页要匹配「这个人此刻知道多少、想要什么」。

---

## 4. 归因口径：首次来源优先

### 4.1 机制

1. 访客第一次带着 `utm_*` 参数进站 → `src/lib/track-client.ts` 把来源写进 `zq_src` cookie（有效期 30 天）。
2. 之后 30 天内的所有事件（包括注册成功）都带这份来源。
3. **后来的 `utm_*` 不覆盖已有来源**（`mergeSource` 的逻辑）。

也就是说：一个访客的生命周期里，只会被**第一次**那个渠道认领。

### 4.2 因此：同一渠道的链接要固定复用

- 链接一旦投放出去，就**固定下来反复用**。朋友圈广告、公众号文末、海报二维码、朋友圈转发 —— 用的都应该是同一条链接。
- **不要每次投放改 `campaign`。** 同一个渠道的链接里 `utm_campaign` 一旦变了，报表里同一个渠道就被拆成两行，看不出哪一波更有效；而且老访客的来源 cookie 还在 30 天有效期内，会和新链接的归因打架。
- 只有在**确实要开一波新推广、并且想单独看它的效果**时，才允许新增一个 campaign 值，并且所有渠道一起换（换季统一换）。
- `utm_source` 更是**终身不变**：改了 id 等于换了个渠道，老链接的历史归因全部对不上。

### 4.3 换链接的正确姿势

| 想做的事 | 正确做法 |
| --- | --- |
| 换个落地页 | 改 `channels.json` 的 `landing` → 重新生成 → **换新链接投放**；老链接继续保留在渠道档案里（历史链接别删，报表里已经归因过的数据靠它解释） |
| 换一波投放 | 换**全站统一**的 campaign 值 |
| 下线一个渠道 | 停投即可，`channels.json` 里那一行留着（历史归因还要解释）；`utm_source` 不要回收给别人 |

---

## 5. 常见错误

| 错误 | 现象 | 正确做法 |
| --- | --- | --- |
| **同一渠道多个 campaign 混用** | 报表「来源归因」里同一个渠道出现两三行，数字对不上，也说不清哪一波有效 | 一个渠道一个 campaign，季度内固定不动；换季全站统一换 |
| **落地页 404** | 投放出去了，点进去是 404 / 页面不存在，白花钱还拿不到数据 | 落地页只能在白名单里（3.1）；新页面上线后再登记、再投放 |
| **参数大小写 / 写法不一致** | 出现 `UTM_SOURCE=`、`WeChat_Moments`、`wechat-moments`，报表里变成两三个陌生来源 | 只用脚本生成的链接，**原样复制**，一个字符都别改 |
| **链接被平台截断导致参数丢失** | 微信/朋友圈/短链把 `?` 后面的内容吃掉，落地页正常但来源是空的 | 二维码和短链场景必须保留**完整** URL（含三个 utm 参数）；先扫码实测一次，确认参数还在，再批量铺物料 |
| **参数被编码两次** | 链接里出现 `%25xx`，埋点解出来的来源是半成品，报表里来源整列都是空 | 用 `scripts/gen-channel-links.cjs` 生成，不要手拼 URL，不要对整条链接做 encode |
| **把 utm 参数拼在 `#` 后面** | 参数变成锚点的一部分，服务器根本收不到 | utm 必须在 `?` 和 `#` 之间，参数顺序无所谓但 `?` 必须在 `#` 前面 |
| **同一个渠道换 id** | 历史归因断档，老渠道的数据凭空消失 | id 终身不变，渠道下线也不回收 |

---

## 6. 怎么看效果

```bash
cd /opt/compliance-saas && node scripts/track-report.cjs 30
```

报表分五段，和渠道有关的是这两段：

### 6.1 「漏斗各级（去重访客）」

获客 → 注册 → 激活 → 付费意图，四级转化率。**访客数按 `visitorId` 去重**（一个浏览器算一个访客），不是按事件条数；转化率 = 本级去重访客数 ÷ 上一级去重访客数。看渠道效果先看这一段的「获客 → 注册」这一跳。

### 6.2 「来源归因（注册成功按渠道）」

这就是本文件要服务的那一段：

- 每一行是一个 `source`，也就是链接里的 **`utm_source`**；数字是**注册成功**的次数和去重用户数。
- 没有 utm 的访问会归到 `(直接访问)`；有 referrer 但没有 utm 的会归到 `referrer:xxx`。这两类不是渠道，别拿来和渠道比。
- 出现在这一段、但**不在** `KNOWN_UTM_SOURCES` 名单里的来源 = 野来源。要么是链接被手拼错了，要么是外部乱写的，需要人工核一下。
- 想知道某个渠道的**流量**而不只是注册数，去看「事件明细」段里 `landing_view` / `pricing_view` 的量，再和这一段的注册数对照，算这个渠道的落地转化。

---

## 7. 怎么生成链接

```bash
# 全部渠道（终端表格）
node scripts/gen-channel-links.cjs

# markdown 表格（贴进文档 / 运营手册）
node scripts/gen-channel-links.cjs --md

# 只看一个渠道
node scripts/gen-channel-links.cjs --channel wechat_moments
```

改渠道的流程：

1. 改 `src/lib/channels.json`（唯一数据源；纯 JSON，不能写注释）。
2. 跑 `node scripts/gen-channel-links.cjs --md`，把新表格贴回本文档第 2 节。
3. 跑 `node tests/unit/channels.test.cjs <项目根目录>`，全绿再提交 —— 单测会比对「数据 / 脚本 / 文档」三方是否一致，对不上直接变红。

类型检查：

```bash
node_modules/.bin/tsc --noEmit --incremental false -p tsconfig.json
```
