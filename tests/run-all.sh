#!/bin/bash
# ============================================================
# 一键跑全部本地回归测试 (Windows Git Bash)
#
# 用法:
#   bash tests/run-all.sh
#
# 覆盖:
#   1. 项目类型检查 (tsc --noEmit)
#   2. 编译被测模块
#   3. 法条校验器单测        (26 项)
#   4. 参考案例脱敏单测      (17 项)
#   4b. 安全整改单测         (PII 脱敏 / 量化闸门 / 文件存储 / 打包与部署规则)
#   5. 定时清理脚本单测      (11 项)
#   6. 部署补丁脚本实跑      (32 项)
#   7. crontab 写入回归      (10 项)
#   8. 一行清理命令验证
#   9. 财务模型引擎单测      (110 项, 基准值取自《中国移动财务模型》Excel 缓存值)
#  10. xlsx 读写器单测       (35 项, 替代 exceljs 的零依赖实现)
#  11. 财务模型导入单测      (21 项)
#  12. 财务模型清洗层单测    (41 项)
#  13. 手写 xlsx 导入回归    (16 项, 证明解析器认得客户真实 Excel 而非只认自家产物)
#  14. 财务工作台 UI 渲染回归 (46 项, 本机没有 PostgreSQL, 用 SSR 渲染抓首屏崩溃)
#  15. 登录限流提示单测      (30 项)
#  16. 图表刻度格式化单测    (32 项, 含"刻度不能长到被 SVG 裁掉"的护栏)
#  17. 转化漏斗埋点单测      (含"报表脚本与事件字典必须一致"的防漂移护栏)
#  18. 转化漏斗看板渲染回归  (本机没有 PostgreSQL, 用 SSR + prisma 打桩)
#  19. 获客落地页渲染冒烟    (行业页/场景页/核查页: 落地页 500 就是投放费白花)
#  20. 漏斗聚合核心单测      (看板与命令行报表同源, 数字必须一致)
#  21. 渠道链接规范单测      (数据/文档/脚本三处一致, 链接只编码一次)
#  22. 部署后路由验证反向测试 (起假服务器让 /cases 返回 500, 断言脚本会 exit 1)
#  23. 渠道落地页守卫      (渠道链接只能指向「公开可访问 + 有获客级埋点」的页面)
#  24. 后台信息架构守卫    (合规模块页不许混进独立工具; 侧边栏不许有点了没反应的项)
#  25. 财务模型导出 Excel 回归 (数字不缩放 + 屏幕与导出同源 + 文件能被 Excel 打开)
#  26. 部署脚本静态守卫    (部署脚本必须自证: 用哪个包 / BUILD_INFO / build 失败要报错)
#  27. 六行业适配表单测    (方法论第六章: 行业检查 + 行业不改变算法 + 导出第 11 张表)
#  28. 共享取数口径单测    (现金循环天数缺任一项就不显示, 不能拿 0 顶出假天数)
#  29. 设置 demo 密码脚本  (密码里的 $ 不能被 shell 吃掉, 且三处落盘都要回读比对)
#
#  29. 设置管理员账号脚本  (一次性明文种子用完即删; 密码里的 $ 不能被 shell 吃掉)
#
#  30. 微信支付回调校验    (验签/时间戳新鲜度/金额比对/退款分流, 失败即拒 + 四组反证)
#  29b. 微信退款权益处置  (全退收回/部分退不动/累计口径, 含四组反证)
#  29c. 支付对账兜底      (主动查单: 门槛/节流/金额比对, 含六组反证)
#  4s. 微信支付下单冒烟守卫 (签名数学真验签 + 关单必须带 mchid + 脚本安全约束)
#  30. 设置微信支付脚本    (APIv3 密钥逐字节落盘; 证书放位; 私钥不进交付包)
#  31. 二维码编码器        (黄金向量 + 定时图形/格式信息/分块顺序三个反证)
#  32. 支付二维码渲染回归  (PC 扫码支付必须真的画出二维码, 不能只打一行 code_url)
#  33. 交付包静态守卫      (中文文件名 / 私钥进包 / 打包与指纹规则不一致)
#  15b. 演示模型夹具守卫  (seed 与验收脚本共用一份数据源; 夹具本身必须是好夹具)
#  4t. JSX 空白子节点守卫 (JSX 注释后漏换行 → 空白变成非 Text 的 string child; 另查会被渲染出来的 ** 星号, 6 项含 2 条反证)
#  4u. 行业风险类型化守卫 (54 条行业项结构 / 金额恒为 0 / 13 处接线 / 分区排序, 34 项)
#  4v. 报告分区渲染守卫 (PDF/DOCX 真跑, 区块标题确实印出来了, 9 项)
#  4w. 行业上下文守卫    (行业参数跨登录跳转不丢: query→cookie→资料 三级回落, 25 项含 6 条反证)
#  4x. 统一层守卫        (实务库 37 章 ⇄ 合规清单 27 章/133 项: 法条表 + 交叉映射 + 页面接线 + 真跑读取边界, 40 项含 15 条反证)
#  4y. 税务依据守卫      (税务清单 20 项依据: 可解析/不得引用废止规范/条款未失效/小微利税率口径/提示词无条号须标注, 12 项含 6 条反证)
#  4z. 定价口径守卫      (对外承诺 ↔ 实现口径: AI 日配额单一事实源/路由权重/未上线功能不得承诺/科目字典条数, 14 项含 5 条反证)
#  4za. 合同依据与量化口径守卫 (合同清单 118 项依据: 规范形式/条号不越界/无泛指依据/效力≠无效/定量规则唯一承载项/formula 与 compute 一致/零输入不造金额/提示词不写死条号, 26 项含 11 条反证)
#  4zb. 税务依据与量化口径守卫 (税务清单 20 项依据: 规范形式/阿拉伯条号/条号不越界/归一不丢信息/无泛指依据/impactKey 真实存在/定量规则唯一承载项/零输入不造金额/合规不产敞口/法定常量逐个核对/注册表条数逐个核对/法定应纳税额不打折/没填≠不满足/keyPoints 真加粗/无自造行业清单, 46 项含 25 条反证)
#  4zc. 条号体例守卫      (客户可见文案里的法条条号必须阿拉伯; 豁免必须写明理由且不能陈旧; 豁免理由要有机械证据; 注入中文条号必报红, 16 项含 4 条反证)
#  4zd. 劳动量化口径守卫  (个保法第57条法定上限 5000 万元/1 亿元(曾差 1000 倍)/兜底公式已删除/清单全挂规则/承载项字段与规则一致/默认值一律 0/零输入不造金额/多承载项登记不陈旧/法定常量单一真相源, 18 项含 8 条反证)
#  4ze. 展示层漂移守卫    (入库产物完整性 + CLI --check 有漂移必报红 + 源在本地时零漂移, 15 项含 5 条反证)
#  4zf. 存量旧口径金额守卫 (旧口径金额认得出/明细没了靠汇总快照认/新报告不误判/付费墙不漏金额/页面与导出同口径/旧兜底文案不许回到别的文件/修复前第9章「一律按 2N」的旧金额也认得出并讲清楚, 18 项含 15 条反证)
#  4zg. 实务库表单 Word 模板守卫 (55 份表单逐份生成/要素与指引逐项印出/六段骨架/下载路由接线/内容护栏/版权红线只许用展示层, 15 项含 6 条反证)
#  4zh. 逐项计算依据守卫 (239 项逐条有公式/占位符与基数一一对应/基数有输入口/expr 合法/同一敞口只一个承载项/缺基数不出钱/无权限只给公式结构/每一项都有「计算依据」前缀/敞口并进报告总额/客户可见文案无「未配置量化公式」/存量旧口径的项要挂逐项说明, 42 项含 13 条反证)
#  4zi. 人数标签统一守卫 (affectedHeadcount 过去挂 9 种标签: 涉及员工数/涉及人数/涉及被派遣人数/涉及非全日制人数/涉及人次/未足额人数/裁减人数/员工数/涉及人数(人); 基准词一律「涉及人数」/法定限定词必须留在计算依据正文, 11 项含 6 条反证)
#  4zj. 要素式诉状上传导入守卫 (客户上传已有诉状 → 抽成要素: 抽不准的一律丢弃/带「万」单位的金额必须拒绝/模型 JSON 容错解析/模板 slug 必须真实/脱敏必须在调模型之前/上传原件不许落盘/预填不许进 URL/占位符与编造的证件号不许进表单/模型给的填写提示不许进表单, 24 项含 13 条反证)
#  4zk. 路由动态段解码守卫 (Next 14 把交给**页面**的动态段再 encodeURIComponent 一次 → 中文 slug 查不到模板 → 404; 所有 [slug] 页面必须先 decodeRouteParam; 解码工具必须写明这个坑, 7 项含 3 条反证)
#  4zl. 要素式诉状标准格式成稿守卫 (63 套范例原文一行不许丢/勾选框一个不许少/骨架不许多出原文没有的字/成稿反读回来再核一遍/PDF 勾选框必须矢量画/范例数据不许漂移/出稿与下载路由不许断, 46 项含 9 条反证)
#  4zm. 行业统计联动守卫 (选不同行业专属审核点数字必须变: 统计口径与审核页实际加载数逐个相等/真渲染 HTML 数字必须变/真跑组件模拟选中行业/5 条反证, 27 项)
#  4zn. 账号标识守卫 (手机号/身份证/统一社会信用代码: 校验位向量/分档校验/归一一致/脱敏与注销确认码/年龄闸门/接线判据/7 条反证, 75 项)
#  4zo. 支付口径守卫 (对外承诺↔实际配置: 定价页「微信支付」行按真实配置渲染/客服联系方式单一事实源/旧价格口径清干净/字段缺失报错必须中文/付费档 CTA 不断链/退款与对账入口在位/凭据按**格式**判定(占位符值一律不合格式)/7 条反证, 48 项)
#  4zp. 分档守卫 (付费模块分档重设计: 档位矩阵==拍板表/定价页勾叉==实际权限(渲染产物)/权益清单⊆access/付费门归位白名单/部署口径同价, 5 条反证)
#  4zq. 密钥副本清理守卫 (deploy.sh 每部署一次必须清掉备份目录与 /opt 根目录里的 .env 明文副本; 只删副本不删正本/正本不可信时拒绝动手/死键副本要删/正本缺键副本要留; 含 7 条反证 + deploy.sh 集成检查)
#  4zr. 账单页提示 + 埋点时机守卫 (账单页通道未就绪时先说清楚/下单接口未就绪→一行不建一条不记/checkout_started 落在 assert 之后下单之前/免费路径不被挡也不记埋点/四处文案同一事实源, 34 项含 3 条反证)
#  4zs. 微信支付公钥模式守卫 (本商户号走公钥模式: 公钥能被真实筛选函数收进来/能力判定/回调验签行为/对账兜底认公钥/3 条反证, 16 项)
#
# 合计 87 步
#
# 不含公网 E2 (需要 demo 密码, 单独跑):
#   node tests/e2e/verify-online.cjs <demo密码>
#   node tests/e2e/verify-finance.cjs <demo密码> [基准URL] [xlsx落地路径]
# ============================================================
set -u
BASE="$(cd "$(dirname "$0")" && pwd)"
ROOT="$(cd "$BASE/.." && pwd)"
OUT="${TMPDIR:-/tmp}/zq-test-out-$$"
PASSED=0
FAILED=0

pass() { PASSED=$((PASSED+1)); echo "  ✓ $1"; }
fail() { FAILED=$((FAILED+1)); echo "  ✗ $1"; }

echo "项目根目录: $ROOT"
echo "输出目录:   $OUT"

echo ""
echo "▶ 1/21 项目类型检查"
if (cd "$ROOT" && ./node_modules/.bin/tsc --noEmit -p tsconfig.json); then
  pass "类型检查"
else
  fail "类型检查"
fi

echo ""
echo "▶ 2/21 编译被测模块"
mkdir -p "$OUT"
if (cd "$ROOT" && ./node_modules/.bin/tsc --outDir "$OUT" --module commonjs --target es2020 \
      --moduleResolution node --skipLibCheck --esModuleInterop \
      src/lib/legal-citation-check.ts src/lib/legal-engine.ts \
      src/lib/finance/engine.ts src/lib/finance/accounts.ts src/lib/finance/import.ts \
      src/lib/finance/serialize.ts src/lib/finance/view.ts src/lib/finance/export.ts \
      src/lib/finance/units.ts src/lib/finance/industry.ts \
      src/lib/login-error.ts \
      src/lib/wechat-notify.ts \
      src/lib/subscription-refund.ts \
      src/lib/payment-reconcile.ts \
      src/lib/qr.ts \
      src/lib/pii-mask.ts src/lib/quantification-gate.ts src/lib/file-storage.ts \
      src/lib/report-detail-status.ts src/lib/pdf-font.ts \
      src/lib/track-format.ts src/lib/track-client.ts \
      src/lib/demo-account.ts src/lib/limit-key.ts src/lib/api-guard.ts \
      src/lib/xlsx/read.ts src/lib/xlsx/write.ts); then
  pass "编译"
else
  fail "编译"
  echo "  (编译失败, 跳过依赖它的测试)"
fi

if [ -f "$OUT/legal-citation-check.js" ] && [ -f "$OUT/finance/engine.js" ]; then
  echo ""
  echo "▶ 3/21 法条校验器单测"
  cp "$BASE/unit/citation-check.test.js" "$OUT/"
  if node "$OUT/citation-check.test.js"; then pass "法条校验器单测"; else fail "法条校验器单测"; fi

  echo ""
  echo "▶ 4/21 参考案例脱敏单测"
  cp "$BASE/unit/legal-engine-sanitize.test.js" "$OUT/"
  if node "$OUT/legal-engine-sanitize.test.js"; then pass "脱敏单测"; else fail "脱敏单测"; fi

  echo ""
  echo "▶ 4b/40 安全整改单测 (PII 脱敏 / 量化闸门 / 文件存储 / 打包规则)"
  cp "$BASE/unit/security-fixes.test.cjs" "$OUT/"
  if node "$OUT/security-fixes.test.cjs" "$ROOT"; then pass "安全整改单测"; else fail "安全整改单测"; fi

  echo ""
  echo "▶ 4c/40 低风险整改单测 (埋点隐私 / 写接口限流 / seed 密码 / finance TOCTOU)"
  cp "$BASE/unit/low-risk-fixes.test.cjs" "$OUT/"
  if node "$OUT/low-risk-fixes.test.cjs" "$ROOT"; then pass "低风险整改单测"; else fail "低风险整改单测"; fi

  echo ""
  echo "▶ 4d/41 后台接口字段裁剪单测 (admin/users 字段白名单 / ai-stats 不回传原文)"
  if node "$BASE/unit/admin-api-fields.test.cjs"; then pass "后台字段裁剪单测"; else fail "后台字段裁剪单测"; fi

  echo ""
  echo "▶ 4d2/42 部署判据守卫 (buildId 是每次构建随机的, 不能当部署成功的证据)"
  if node "$BASE/unit/build-id-semantics.test.cjs" "$ROOT"; then pass "部署判据守卫"; else fail "部署判据守卫"; fi

  echo ""
  echo "▶ 4d3/42 首页排版守卫 (容器必须铺满视口 + 三件事的两张卡不许空旷)"
  if node "$BASE/unit/home-layout.test.cjs" "$ROOT"; then pass "首页排版守卫"; else fail "首页排版守卫"; fi

  echo ""
  echo "▶ 4e/42 API 错误信息不外泄单测 (响应体不含异常原文 / 5xx 必须有日志)"
  if node "$BASE/unit/api-error-leak.test.cjs"; then pass "错误信息不外泄单测"; else fail "错误信息不外泄单测"; fi

  echo ""
  echo "▶ 4f/43 业务写接口限流实跑单测 (真跑 guardWrite/checkRateLimit, 只替计数器存储)"
  cp "$BASE/unit/write-guard-runtime.test.cjs" "$OUT/"
  cp "$BASE/unit/stub-prisma-ratelimit.cjs" "$OUT/"
  # ⚠ 必须带 NODE_PATH: api-guard.js 依赖 next/server,
  #   而编译产物在临时目录里, 裸模块名解析不到。
  if NODE_PATH="$ROOT/node_modules" node "$OUT/write-guard-runtime.test.cjs" "$ROOT"; then
    pass "写接口限流实跑单测"
  else
    fail "写接口限流实跑单测"
  fi

  echo ""
  echo "▶ 4g/45 口令策略单测 (弱口令/连续序列/键盘序列, 90 项)"
  if node "$BASE/unit/password-policy.test.cjs" "$ROOT"; then pass "口令策略单测"; else fail "口令策略单测"; fi

  echo ""
  echo "▶ 4h/46 注册策略单测 (邮箱枚举口径 + 试用天数统一到 plans.ts, 24 项)"
  if node "$BASE/unit/registration-policy.test.cjs" "$ROOT"; then pass "注册策略单测"; else fail "注册策略单测"; fi

  echo ""
  echo "▶ 4i/47 数据保留期策略单测 (备份/报告/文书/埋点的保留与清理, 16 项)"
  if node "$BASE/unit/retention-policy.test.cjs" "$ROOT"; then pass "保留期策略单测"; else fail "保留期策略单测"; fi

  echo ""
  echo "▶ 4j/48 对外政策页事实一致性守卫 (只许写平台真实存在的东西, 18 项)"
  if node "$BASE/unit/policy-claims.test.cjs" "$ROOT"; then pass "政策页事实一致性守卫"; else fail "政策页事实一致性守卫"; fi

  echo ""
  echo "▶ 4k/49 logrotate 重复登记检查器单测 (两个规则管同一文件 → 整轮轮转都不做, 22 项)"
  if node "$BASE/unit/logrotate-dups.test.cjs"; then pass "logrotate 重复登记检查器单测"; else fail "logrotate 重复登记检查器单测"; fi

  echo ""
  echo "▶ 4l/50 应用日志跨部署保留守卫 (实跑: 暂存→搬走→还原, 17 项)"
  if bash "$BASE/deploy/logs-preserve.test.sh"; then pass "应用日志跨部署保留守卫"; else fail "应用日志跨部署保留守卫"; fi

  echo ""
  echo "▶ 4m/51 logrotate 干跑结果分类守卫 (用线上真实输出实跑, 23 项)"
  if bash "$BASE/deploy/logrotate-classify.test.sh"; then pass "logrotate 干跑结果分类守卫"; else fail "logrotate 干跑结果分类守卫"; fi

  echo ""
  echo "▶ 4n/52 备份目录清理守卫 (备份目录不该留用户 PII, 18 项)"
  if bash "$BASE/deploy/backup-cleanup.test.sh"; then pass "备份目录清理守卫"; else fail "备份目录清理守卫"; fi

  echo ""
  echo "▶ 4o/53 seed 不得删除用户作答守卫 (级联删 AuditAnswer, 7 项)"
  if bash "$BASE/deploy/seed-keeps-answers.test.sh"; then pass "seed 保留用户作答守卫"; else fail "seed 保留用户作答守卫"; fi

  echo ""
  echo "▶ 4p/54 审核点稳定键唯一性守卫 (编译后真跑, 3 项)"
  if bash "$BASE/deploy/checklist-stable-key.test.sh"; then pass "审核点稳定键唯一性守卫"; else fail "审核点稳定键唯一性守卫"; fi

  echo ""
  echo "▶ 4q/55 报告明细缺失守卫 (判定口径 + 页面/导出不出空表 + 告警 + 只读巡检, 46 项)"
  cp "$BASE/unit/report-detail-missing.test.cjs" "$OUT/"
  if node "$OUT/report-detail-missing.test.cjs" "$OUT" "$ROOT"; then
    pass "报告明细缺失守卫"
  else
    fail "报告明细缺失守卫"
  fi

  echo ""
  echo "▶ 4r/56 导出 PDF 中文字体守卫 (不注册字体 → 中文全是乱码, 33 项)"
  cp "$BASE/unit/pdf-cjk-font.test.cjs" "$OUT/"
  if node "$OUT/pdf-cjk-font.test.cjs" "$OUT" "$ROOT"; then
    pass "导出 PDF 中文字体守卫"
  else
    fail "导出 PDF 中文字体守卫"
  fi

  echo ""
  echo "▶ 4t/59 JSX 渲染守卫 (注释后漏换行 → 空白变成非 Text 的 string child; 会被渲染出来的 ** 星号, 6 项含 2 条反证)"
  # ⚠ 这个守卫**不复制到 $OUT**: 它要读真实的 src/**/*.tsx 并自己编译真实源码,
  #   放在仓库里跑路径最可靠(子进程里的 react/jsx-runtime 靠 NODE_PATH 解析)。
  if node "$BASE/unit/jsx-whitespace.test.cjs" "$BASE" "$ROOT"; then
    pass "JSX 空白子节点守卫"
  else
    fail "JSX 空白子节点守卫"
  fi

  echo ""
  echo "▶ 4u/60 行业风险类型化守卫 (54 条行业项 / 金额恒为 0 / 13 处接线 / 分区排序, 34 项)"
  # ⚠ 同样**不复制到 $OUT**: 它要编译并 require 真实的 src/lib/**.ts,
  #   还要静态读 src/app 与 src/components 的接线 —— 留在仓库里跑最可靠。
  if node "$BASE/unit/industry-items.test.cjs" "$ROOT"; then
    pass "行业风险类型化守卫"
  else
    fail "行业风险类型化守卫"
  fi

  echo ""
  echo "▶ 4v/61 报告分区渲染守卫 (PDF/DOCX 真渲染, 区块标题确实印出来了, 9 项)"
  # ⚠ 同样**不复制到 $OUT**: 它要编译真实的 pdf-report.tsx / doc-generator.ts,
  #   并在子进程里渲染(react/jsx-runtime 靠 NODE_PATH 解析)。
  if node "$BASE/unit/report-partition-render.test.cjs" "$ROOT"; then
    pass "报告分区渲染守卫"
  else
    fail "报告分区渲染守卫"
  fi

  echo ""
  echo "▶ 4w/64 行业上下文守卫 (行业参数跨登录跳转不丢, 25 项)"
  # ⚠ 同样**不复制到 $OUT**: 它要编译并 require 真实的 src/lib/**.ts,
  #   还要静态读模块页/表单/CTA/落地页的接线 —— 留在仓库里跑最可靠。
  if node "$BASE/unit/industry-context.test.cjs" "$ROOT"; then
    pass "行业上下文守卫"
  else
    fail "行业上下文守卫"
  fi

  echo ""
  echo "▶ 4x/74 统一层守卫 (法条表 + 37 章⇄133 项交叉映射 + 页面接线 + 真跑读取边界, 40 项含 15 条反证)"
  # ⚠ 同样**不复制到 $OUT**: 它自己会把 src/lib/**.ts 编译到自己的临时目录,
  #   并静态读 5 个接线点的源码 —— 留在仓库里跑最可靠。
  if node "$BASE/unit/unified-layer.test.cjs" "$ROOT"; then
    pass "统一层守卫"
  else
    fail "统一层守卫"
  fi

  echo ""
  echo "▶ 4y/74 税务依据守卫 (依据可解析/不得引用废止规范/条款未失效/小微利税率口径/提示词无条号须标注, 12 项含 6 条反证)"
  # ⚠ 同样**不复制到 $OUT**: 它要编译并 require 真实的 src/lib/**.ts —— 留在仓库里跑最可靠。
  if node "$BASE/unit/tax-basis.test.cjs" "$ROOT"; then
    pass "税务依据守卫"
  else
    fail "税务依据守卫"
  fi

  echo ""
  echo "▶ 4z/74 定价口径守卫 (AI 日配额单一事实源/各路由扣点权重/未上线功能不得承诺/科目字典条数, 14 项含 5 条反证)"
  # ⚠ 同样**不复制到 $OUT**: 它要编译并 require 真实的 src/lib/**.ts, 并且变异反证
  #   要在临时目录里**再编译一次** —— 留在仓库里跑最可靠。
  if node "$BASE/unit/pricing-consistency.test.cjs" "$ROOT"; then
    pass "定价口径守卫"
  else
    fail "定价口径守卫"
  fi

  echo ""
  echo "▶ 4za/74 合同依据与量化口径守卫 (依据规范形式/条号不越界/无泛指依据/效力≠无效/定量规则唯一承载项/formula 与 compute 一致/零输入不造金额/提示词不写死条号, 26 项含 11 条反证)"
  # ⚠ 同样**不复制到 $OUT**: 它要编译并 require 真实的 src/lib/**.ts —— 留在仓库里跑最可靠。
  if node "$BASE/unit/contract-basis.test.cjs" "$ROOT"; then
    pass "合同依据与量化口径守卫"
  else
    fail "合同依据与量化口径守卫"
  fi

  echo ""
  echo "▶ 4zb/74 税务依据与量化口径守卫 (依据规范形式/阿拉伯条号/条号不越界/归一不丢信息/无泛指依据/impactKey 真实存在/定量规则唯一承载项/零输入不造金额/合规不产敞口/法定常量逐个核对/注册表条数逐个核对/法定应纳税额不打折/没填≠不满足/keyPoints 真加粗/无自造行业清单, 46 项含 25 条反证)"
  # ⚠ 同样**不复制到 $OUT**: 它要编译并 require 真实的 src/lib/**.ts —— 留在仓库里跑最可靠。
  if node "$BASE/unit/tax-quant.test.cjs" "$ROOT"; then
    pass "税务依据与量化口径守卫"
  else
    fail "税务依据与量化口径守卫"
  fi

  echo ""
  echo "▶ 4zc/74 条号体例守卫 (客户可见文案里的法条条号必须阿拉伯/豁免必须写明理由且不能陈旧/豁免理由要有机械证据/注入中文条号必报红, 16 项含 4 条反证)"
  # ⚠ 不复制到 $OUT: 它读真实的 src/** + content/labour-guide/** —— 留在仓库里跑最可靠。
  if node "$BASE/unit/citation-numeral.test.cjs" "$ROOT"; then
    pass "条号体例守卫"
  else
    fail "条号体例守卫"
  fi

  echo ""
  echo "▶ 4zd/74 劳动量化口径守卫 (个保法第57条法定上限 5000 万元/1 亿元(曾差 1000 倍)/兜底公式已删除/清单全挂规则/承载项字段与规则一致/默认值一律 0/零输入不造金额/多承载项登记不陈旧且必须有 exposureGroup 缓解/第9章 N 与 2N 法定映射/N=1 与 2N=2 的法条口径/同组取最高档真跑不出现 3N/法定常量单一真相源, 26 项含 12 条反证)"
  # ⚠ 同样**不复制到 $OUT**: 它要编译并 require 真实的 src/lib/**.ts —— 留在仓库里跑最可靠。
  if node "$BASE/unit/labour-quant.test.cjs" "$ROOT"; then
    pass "劳动量化口径守卫"
  else
    fail "劳动量化口径守卫"
  fi

  echo ""
  echo "▶ 4ze/74 展示层漂移守卫 (产物完整性: 条数/无中文条号/无书名/图表只指自绘 SVG/依据规范形式; CLI --check 有漂移必报红; 源在本地时零漂移, 15 项含 5 条反证)"
  # ⚠ 不复制到 $OUT: 它读真实的 content/labour-guide/** —— 留在仓库里跑最可靠。
  if node "$BASE/unit/site-safe-drift.test.cjs" "$ROOT"; then
    pass "展示层漂移守卫"
  else
    fail "展示层漂移守卫"
  fi

  echo ""
  echo "▶ 4zf/75 存量旧口径金额守卫 (旧口径金额认得出/明细没了靠汇总快照认/新报告不误判/付费墙不漏金额/页面与导出同口径/旧兜底文案不许回到别的文件/修复前第9章「一律按 2N」的旧金额也认得出并讲清楚, 18 项含 15 条反证)"
  # ⚠ 不复制到 $OUT: 它要编译并 require 真实的 src/lib/**.ts, 并且做变异反证
  #   —— 必须在临时目录里*再编译一次*。留在仓库里跑最可靠。
  if node "$BASE/unit/report-estimate-basis.test.cjs" "$ROOT"; then
    pass "存量旧口径金额守卫"
  else
    fail "存量旧口径金额守卫"
  fi

  echo ""
  echo "▶ 4zg/75 实务库表单 Word 模板守卫 (55 份表单逐份生成/要素与指引逐项印出/六段骨架/下载路由接线/内容护栏/版权红线只许用展示层, 15 项含 6 条反证)"
  # ⚠ 同样**不复制到 $OUT**: 它要编译真实的 src/lib/labour-guide-forms.ts,
  #   还要真跑 docx 生成并逐份核对文本层 —— 留在仓库里跑最可靠。
  if node "$BASE/unit/guide-form-docx.test.cjs" "$ROOT"; then
    pass "实务库表单 Word 模板守卫"
  else
    fail "实务库表单 Word 模板守卫"
  fi

  echo ""
  echo "▶ 4zh/75 逐项计算依据守卫 (239 项逐条有公式/占位符与基数一一对应/基数有输入口/expr 合法/同一敞口只一个承载项/缺基数不出钱/无权限只给公式结构/每一项都有「计算依据」前缀/敞口并进报告总额/客户可见文案无「未配置量化公式」/存量旧口径的项要挂逐项说明, 42 项含 13 条反证)"
  # ⚠ 同样**不复制到 $OUT**: 它要编译真实的 src/lib/quant-basis*.ts 并逐条跑变异反证。
  if node "$BASE/unit/quant-basis.test.cjs" "$ROOT"; then
    pass "逐项计算依据守卫"
  else
    fail "逐项计算依据守卫"
  fi

  echo ""
  echo "▶ 4zi/76 人数标签统一守卫 (affectedHeadcount 基准词一律「涉及人数」/表单字段与登记表字段与公式基数名与引擎输入全部统一/公式正文无旧基准词/法定限定词不许被统一抹掉/扫描有效性自证, 11 项含 6 条反证)"
  # ⚠ 不复制到 $OUT: 它要转译真实的 src/lib/**.ts 并逐条跑变异反证 —— 留在仓库里跑最可靠。
  if node "$BASE/unit/headcount-label.test.cjs" "$ROOT"; then
    pass "人数标签统一守卫"
  else
    fail "人数标签统一守卫"
  fi

  echo ""
  echo "▶ 4zj/78 要素式诉状上传导入守卫 (客户上传的诉状抽成要素: 自造字段一律丢弃/非法枚举值一律不进表单/带「万」单位的金额必须拒绝/模型 JSON 容错解析/模板 slug 必须真实/脱敏必须在调模型之前/上传原件不许落盘/预填不许进 URL/占位符与编造的证件号不许进表单/模型给的填写提示不许进表单, 24 项含 13 条反证)"
  # ⚠ 不复制到 $OUT: 它要转译真实的 src/lib/yaosu-import.ts 与 src/lib/data/legal-templates.ts,
  #   并逐条跑变异反证 —— 留在仓库里跑最可靠。
  if node "$BASE/unit/yaosu-import.test.cjs" "$ROOT"; then
    pass "要素式诉状上传导入守卫"
  else
    fail "要素式诉状上传导入守卫"
  fi

  echo ""
  echo "▶ 4zk/79 路由动态段解码守卫 (Next 14 把页面动态段再 encodeURIComponent 一次 → 中文 slug 查不到模板 → 404; 所有 [slug] 页面必须先 decodeRouteParam; 解码工具必须写明这个坑, 7 项含 3 条反证)"
  # ⚠ 不复制到 $OUT: 它要转译真实的 src/lib/route-param.ts 并对 src 树做变异反证。
  if node "$BASE/unit/route-params.test.cjs" "$ROOT"; then
    pass "路由动态段解码守卫"
  else
    fail "路由动态段解码守卫"
  fi

  echo ""
  echo "▶ 4zl/80 要素式诉状标准格式成稿守卫 (63 套范例原文一行不许丢/勾选框一个不许少/骨架不许多出原文没有的字/成稿反读回来再核一遍/PDF 勾选框必须矢量画不许用字符/范例数据不许漂移/出稿与下载路由不许断, 46 项含 9 条反证)"
  # ⚠ 不复制到 $OUT: 它要转译真实的 src/lib/yaosu-standard/** 与 src/lib/data/yaosu-standard-texts.ts,
  #   并真渲染 63 份 docx 反读核对 —— 留在仓库里跑最可靠。
  if node "$BASE/unit/yaosu-standard.test.cjs" "$ROOT"; then
    pass "要素式诉状标准格式成稿守卫"
  else
    fail "要素式诉状标准格式成稿守卫"
  fi

  echo ""
  echo "▶ 4zm/80 行业统计联动守卫 (选不同行业专属审核点数字必须变: 统计口径与审核页实际加载数逐个相等/真渲染 HTML 数字必须变/真跑组件模拟选中行业/5 条反证, 27 项)"
  # ⚠ 不复制到 $OUT: 它要转译真实的 src/lib/industry-stats.ts 与三个组件,
  #   并真跑组件模拟「用户选了别的行业」—— 留在仓库里跑最可靠。
  if node "$BASE/unit/industry-stats.test.cjs" "$ROOT"; then
    pass "行业统计联动守卫"
  else
    fail "行业统计联动守卫"
  fi

  echo ""
  echo "▶ 4zn/81 账号标识守卫 (手机号/身份证/统一社会信用代码: 校验位向量/分档校验/归一一致/脱敏/年龄闸门/接线, 75 项含 7 条反证)"
  # ⚠ 不复制到 $OUT: 它自己会把 src/lib/account-identifier.ts 转译到临时目录再 require,
  #   还会**改坏真实源码**跑反证(改完立刻还原) —— 留在仓库里跑最可靠。
  if node "$BASE/unit/account-identifier.test.cjs" "$ROOT"; then
    pass "账号标识守卫"
  else
    fail "账号标识守卫"
  fi

  echo ""
  echo "▶ 4zo/82 支付口径守卫 (对外承诺↔实际配置: 定价页微信支付行/客服信息单一事实源/旧价格口径/中文报错/CTA/退款与对账入口, 48 项含 7 条反证)"
  # ⚠ 不复制到 $OUT: 它要**编译整个 src** 再用 react-dom/server 真渲染定价页,
  #   判据落在**渲染产物**上; 反证组还会复制变异副本重新编译再真跑。
  #   编译产物放在 node_modules/.cache 下(临时目录没有 node_modules, require 会炸)。
  if node "$BASE/unit/payment-claims.test.cjs" "$ROOT"; then
    pass "支付口径守卫"
  else
    fail "支付口径守卫"
  fi

  echo ""
  echo "▶ 4zp/84 分档守卫 (档位矩阵==拍板表/定价页勾叉==实际权限(渲染产物)/权益清单⊆access/付费门归位白名单/部署口径同价, 11 项含 5 条反证)"
  # ⚠ 不复制到 $OUT: 它要**编译整个 src** 再用 react-dom/server 真渲染定价页,
  #   判据落在**渲染产物**上; 反证组还会复制变异副本重新编译再真跑。
  #   编译产物放在 node_modules/.cache 下(临时目录没有 node_modules, require 会炸)。
  if node "$BASE/unit/plan-tiering.test.cjs" "$ROOT"; then
    pass "分档守卫"
  else
    fail "分档守卫"
  fi

  echo ""
  echo "▶ 4zp2/84 出站个人信息守卫 + 凭据明文守卫 (strict 链路真跑抓包看 body 里还有没有身份证/手机号; documented 链路必须照发原文; 未登记通道 fail-closed; 通道表==拍板表; 交付包里不许留明文口令, 33 项含 6 条反证)"
  # ⚠ 同样不复制到 $OUT: 它要编译 src/lib/{pii-mask,outbound-pii-guard,llm}.ts 再真跑,
  #   反证组还会复制变异副本重新编译再真跑(编译失败不算反证成立)。
  if node "$BASE/unit/outbound-pii-guard.test.cjs" "$ROOT"; then
    pass "出站个人信息守卫"
  else
    fail "出站个人信息守卫"
  fi

  echo ""
  echo "▶ 4zr/86 账单页提示 + 埋点时机守卫 (账单页未就绪时先说清楚/未就绪→不建行不记埋点/checkout_started 落在 assert 之后下单之前/免费路径不被挡/四处文案同一事实源, 34 项含 3 条反证)"
  # ⚠ 不复制到 $OUT: 它要**编译真实 src** 再真渲染账单页、真发 POST 请求,
  #   判据落在**渲染产物**与**实际写库/埋点调用**上;
  #   反证组还会复制变异副本重新编译再真跑(变异副本必须放在 node_modules 之外,
  #   否则 tsc 不会给被 import 的文件产出 .js → 反证变成假失败)。
  if node "$BASE/unit/billing-notice.test.cjs" "$ROOT"; then
    pass "账单页提示 + 埋点时机守卫"
  else
    fail "账单页提示 + 埋点时机守卫"
  fi

  echo ""
  echo "▶ 4zs/87 微信支付公钥模式守卫 (公钥能被真实筛选函数收进来/能力判定/回调验签行为/对账兜底认公钥/3 条反证)"
  # ⚠ 不复制到 $OUT: 它要**编译真实 src/lib/** 再真跑筛选函数与回调判定,
  #   判据落在**真实模块的行为**上(以前那几行筛选逻辑零覆盖 → 单测全绿是假象)。
  if node "$BASE/unit/wechat-public-key-mode.test.cjs" "$ROOT"; then
    pass "微信支付公钥模式守卫"
  else
    fail "微信支付公钥模式守卫"
  fi

  echo ""
  echo "▶ 9/21 财务模型引擎单测"
  cp "$BASE/unit/finance-engine.test.cjs" "$OUT/"
  if node "$OUT/finance-engine.test.cjs"; then pass "财务模型引擎单测"; else fail "财务模型引擎单测"; fi

  echo ""
  echo "▶ 10/21 xlsx 读写器单测"
  cp "$BASE/unit/xlsx-io.test.cjs" "$OUT/"
  if node "$OUT/xlsx-io.test.cjs" "$ROOT"; then pass "xlsx 读写器单测"; else fail "xlsx 读写器单测"; fi

  echo ""
  echo "▶ 11/21 财务模型导入单测"
  cp "$BASE/unit/finance-import.test.cjs" "$OUT/"
  if node "$OUT/finance-import.test.cjs" "$ROOT"; then pass "财务模型导入单测"; else fail "财务模型导入单测"; fi

  echo ""
  echo "▶ 12/21 财务模型清洗层单测"
  cp "$BASE/unit/finance-serialize.test.cjs" "$OUT/"
  if node "$OUT/finance-serialize.test.cjs"; then pass "财务模型清洗层单测"; else fail "财务模型清洗层单测"; fi

  echo ""
  echo "▶ 12b/21 合规敞口 → 现金流缺口 闭环单测"
  cp "$BASE/unit/finance-compliance.test.cjs" "$OUT/"
  if node "$OUT/finance-compliance.test.cjs"; then pass "合规敞口闭环单测"; else fail "合规敞口闭环单测"; fi

  echo ""
  echo "▶ 12c/21 收入驱动线(量价拆解)单测"
  cp "$BASE/unit/finance-revenue-lines.test.cjs" "$OUT/"
  # ⚠ 必须带 NODE_PATH: 这条测试会 require finance/export.js,
  #   它依赖 xlsx/write.js → jszip, 而编译产物在临时目录里, 裸模块名解析不到。
  if NODE_PATH="$ROOT/node_modules" node "$OUT/finance-revenue-lines.test.cjs"; then
    pass "收入驱动线单测"
  else
    fail "收入驱动线单测"
  fi

  echo ""
  echo "▶ 12d/21 六行业适配表单测"
  cp "$BASE/unit/finance-industry.test.cjs" "$OUT/"
  # ⚠ 同样需要 NODE_PATH: 会 require finance/export.js → xlsx/write.js → jszip
  if NODE_PATH="$ROOT/node_modules" node "$OUT/finance-industry.test.cjs" "$OUT" "$ROOT"; then
    pass "行业适配单测"
  else
    fail "行业适配单测"
  fi

  echo ""
  echo "▶ 12e/21 共享取数口径单测(现金循环天数不显示假数)"
  cp "$BASE/unit/finance-view.test.cjs" "$OUT/"
  if NODE_PATH="$ROOT/node_modules" node "$OUT/finance-view.test.cjs" "$OUT"; then
    pass "共享取数口径单测"
  else
    fail "共享取数口径单测"
  fi

  echo ""
  echo "▶ 13/21 手写 xlsx 导入回归"
  cp "$BASE/unit/foreign-import.test.cjs" "$OUT/"
  if node "$OUT/foreign-import.test.cjs" "$ROOT"; then pass "手写 xlsx 导入回归"; else fail "手写 xlsx 导入回归"; fi

  echo ""
  echo "▶ 15/21 登录限流提示单测"
  cp "$BASE/unit/login-error.test.cjs" "$OUT/"
  if node "$OUT/login-error.test.cjs"; then pass "登录限流提示单测"; else fail "登录限流提示单测"; fi

  echo ""
  echo "▶ 15b/38 演示模型夹具守卫 (seed 与验收脚本共用同一份数据源)"
  cp "$BASE/unit/demo-fixture.test.cjs" "$OUT/"
  if node "$OUT/demo-fixture.test.cjs" "$OUT" "$ROOT"; then
    pass "演示模型夹具守卫"
  else
    fail "演示模型夹具守卫"
  fi
else  fail "法条校验器单测 (跳过: 没编译出产物)"
  fail "脱敏单测 (跳过: 没编译出产物)"
  fail "财务模型引擎单测 (跳过: 没编译出产物)"
  fail "xlsx 读写器单测 (跳过: 没编译出产物)"
  fail "财务模型导入单测 (跳过: 没编译出产物)"
  fail "财务模型清洗层单测 (跳过: 没编译出产物)"
  fail "手写 xlsx 导入回归 (跳过: 没编译出产物)"
  fail "登录限流提示单测 (跳过: 没编译出产物)"
fi

echo ""
echo "▶ 5/21 定时清理脚本单测"
if node "$BASE/unit/cleanup.test.cjs"; then pass "cleanup 单测"; else fail "cleanup 单测"; fi

echo ""
echo "▶ 6/21 部署补丁脚本实跑"
if bash "$BASE/deploy/patch-post-deploy.test.sh"; then pass "补丁脚本实跑"; else fail "补丁脚本实跑"; fi

echo ""
echo "▶ 7/21 crontab 写入回归"
if bash "$BASE/deploy/crontab.test.sh"; then pass "crontab 回归"; else fail "crontab 回归"; fi

echo ""
echo "▶ 8/21 一行清理命令验证"
if bash "$BASE/deploy/one-liner.test.sh"; then pass "一行清理命令"; else fail "一行清理命令"; fi

# UI 渲染回归要单独编译一份(jsx + commonjs + 路径别名), 与第 2 步的编译产物混在一起会串目录
echo ""
echo "▶ 14/21 财务工作台 UI 渲染回归"
UI_OUT="$OUT/ui"
mkdir -p "$UI_OUT"
if (cd "$ROOT" && ./node_modules/.bin/tsc -p tests/tsconfig.ui.json --outDir "$UI_OUT"); then
  cp "$BASE/unit/finance-ui-render.test.cjs" "$UI_OUT/"
  cp "$BASE/unit/finance-format.test.cjs" "$UI_OUT/"
  cp "$BASE/unit/stub-next-link.cjs" "$UI_OUT/"
  cp "$BASE/unit/stub-next-navigation.cjs" "$UI_OUT/"
  cp "$BASE/unit/stub-next-auth-react.cjs" "$UI_OUT/"
  if NODE_PATH="$ROOT/node_modules" node "$UI_OUT/finance-ui-render.test.cjs" "$ROOT" "$UI_OUT"; then
    pass "UI 渲染回归"
  else
    fail "UI 渲染回归"
  fi

  echo ""
  echo "▶ 16/21 图表刻度格式化单测"
  if NODE_PATH="$ROOT/node_modules" node "$UI_OUT/finance-format.test.cjs" "$UI_OUT" "$ROOT"; then
    pass "图表刻度格式化单测"
  else
    fail "图表刻度格式化单测"
  fi

  echo ""
  echo "▶ 17/21 转化漏斗埋点单测"
  cp "$BASE/unit/track-events.test.cjs" "$UI_OUT/"
  if NODE_PATH="$ROOT/node_modules" node "$UI_OUT/track-events.test.cjs" "$UI_OUT" "$ROOT"; then
    pass "转化漏斗埋点单测"
  else
    fail "转化漏斗埋点单测"
  fi

  echo ""
  echo "▶ 18/21 转化漏斗看板渲染回归"
  cp "$BASE/unit/track-admin-render.test.cjs" "$UI_OUT/"
  cp "$BASE/unit/stub-prisma.cjs" "$UI_OUT/"
  if NODE_PATH="$ROOT/node_modules" node "$UI_OUT/track-admin-render.test.cjs" "$ROOT" "$UI_OUT"; then
    pass "转化漏斗看板渲染回归"
  else
    fail "转化漏斗看板渲染回归"
  fi

  echo ""
  echo "▶ 19/35 获客落地页渲染冒烟"
  cp "$BASE/unit/marketing-pages-render.test.cjs" "$UI_OUT/"
  cp "$BASE/unit/stub-next-navigation-throw.cjs" "$UI_OUT/"
  if NODE_PATH="$ROOT/node_modules" node "$UI_OUT/marketing-pages-render.test.cjs" "$ROOT" "$UI_OUT"; then
    pass "获客落地页渲染冒烟"
  else
    fail "获客落地页渲染冒烟"
  fi

  echo ""
  echo "▶ 19b/35 支付二维码渲染回归 (PC 扫码支付必须真的画出二维码)"
  cp "$BASE/unit/payment-qr-render.test.cjs" "$UI_OUT/"
  if NODE_PATH="$ROOT/node_modules" node "$UI_OUT/payment-qr-render.test.cjs" "$ROOT" "$UI_OUT"; then
    pass "支付二维码渲染回归"
  else
    fail "支付二维码渲染回归"
  fi
else
  fail "UI 渲染回归 (跳过: 没编译出产物)"
  fail "图表刻度格式化单测 (跳过: 没编译出产物)"
fi

echo ""
echo "▶ 20/21 漏斗聚合核心与报表渲染单测"
if node "$BASE/unit/track-report-core.test.cjs" "$ROOT"; then
  pass "漏斗聚合核心单测"
else
  fail "漏斗聚合核心单测"
fi

echo ""
echo "▶ 21/21 渠道链接规范单测"
if NODE_PATH="$ROOT/node_modules" node "$BASE/unit/channels.test.cjs" "$ROOT"; then
  pass "渠道链接规范单测"
else
  fail "渠道链接规范单测"
fi

echo ""
echo "▶ 22/22 部署后路由验证反向测试"
if bash "$BASE/deploy/verify-routes.test.sh"; then
  pass "路由验证反向测试"
else
  fail "路由验证反向测试"
fi

echo ""
echo "▶ 23/23 渠道落地页守卫"
if node "$BASE/unit/channel-landing-guard.test.cjs" "$ROOT"; then
  pass "渠道落地页守卫"
else
  fail "渠道落地页守卫"
fi

echo ""
echo "▶ 24/24 后台信息架构守卫"
cp "$BASE/unit/dashboard-ia.test.cjs" "$UI_OUT/"
cp "$BASE/unit/stub-auth-helpers.cjs" "$UI_OUT/"
if NODE_PATH="$ROOT/node_modules" node "$UI_OUT/dashboard-ia.test.cjs" "$ROOT" "$UI_OUT"; then
  pass "后台信息架构守卫"
else
  fail "后台信息架构守卫"
fi

echo ""
echo "▶ 25/25 财务模型导出 Excel 回归"
cp "$BASE/unit/finance-export.test.cjs" "$UI_OUT/"
if NODE_PATH="$ROOT/node_modules" node "$UI_OUT/finance-export.test.cjs" "$ROOT" "$UI_OUT"; then
  pass "财务模型导出 Excel 回归"
else
  fail "财务模型导出 Excel 回归"
fi

echo ""
echo "▶ 26/26 部署脚本静态守卫"
if bash "$BASE/deploy/deploy-script.test.sh"; then
  pass "部署脚本静态守卫"
else
  fail "部署脚本静态守卫"
fi

echo ""
echo "▶ 27/32 设置 demo 密码脚本单测"
if bash "$BASE/deploy/set-demo-password.test.sh"; then
  pass "设置 demo 密码脚本单测"
else
  fail "设置 demo 密码脚本单测"
fi

echo ""
echo "▶ 28/32 设置管理员账号脚本单测"
if bash "$BASE/deploy/set-admin-account.test.sh"; then
  pass "设置管理员账号脚本单测"
else
  fail "设置管理员账号脚本单测"
fi

echo ""
echo "▶ 29/33 微信支付回调校验单测 (验签/时间戳/金额比对/退款分流, 含反证)"
cp "$BASE/unit/wechat-notify.test.cjs" "$OUT/"
if node "$OUT/wechat-notify.test.cjs" "$OUT"; then
  pass "微信支付回调校验单测"
else
  fail "微信支付回调校验单测"
fi

echo ""
echo "▶ 29b/36 微信退款权益处置单测 (全退收回/部分退不动/累计口径, 含反证)"
cp "$BASE/unit/subscription-refund.test.cjs" "$OUT/"
if node "$OUT/subscription-refund.test.cjs" "$OUT"; then
  pass "微信退款权益处置单测"
else
  fail "微信退款权益处置单测"
fi

echo ""
echo "▶ 29c/38 支付对账兜底单测 (主动查单: 门槛/节流/金额比对, 含六组反证)"
# ⚠ 这个测试**不复制到 $OUT**: 它的第 4 节要读**仓库里的源码**(接线守卫扫路由文件),
#   复制过去 __dirname 就变成 $OUT, 源码路径全错(踩过: 报「找不到状态轮询路由」)。
#   编译产物(payment-reconcile.js)仍在 $OUT —— 用 argv[2] 传进去。
if node "$BASE/unit/payment-reconcile.test.cjs" "$OUT"; then
  pass "支付对账兜底单测"
else
  fail "支付对账兜底单测"
fi

echo ""
echo "▶ 4s/38 微信支付下单冒烟守卫 (签名数学/关单带 mchid/脚本安全约束)"
# ⚠ 这条**不联网**: 它验的是「冒烟脚本的签名数学对不对 + 关单请求带没带 mchid」。
#   真下单要在服务器上跑 deploy/verify-wechat-pay.cjs(需要商户凭据)。
if node "$BASE/unit/wechat-pay-smoke.test.cjs"; then
  pass "微信支付下单冒烟守卫"
else
  fail "微信支付下单冒烟守卫"
fi

echo ""
echo "▶ 30/35 设置微信支付脚本单测"
if bash "$BASE/deploy/set-wechat-pay.test.sh"; then
  pass "设置微信支付脚本单测"
else
  fail "设置微信支付脚本单测"
fi

echo ""
echo "▶ 31/35 二维码编码器单测 (黄金向量 + 定时图形/格式信息反证)"
cp "$BASE/unit/qr.test.cjs" "$OUT/"
if node "$OUT/qr.test.cjs" "$OUT"; then
  pass "二维码编码器单测"
else
  fail "二维码编码器单测"
fi

echo ""
echo "▶ 32/37 交付包静态守卫 (中文文件名会让服务器指纹对不上)"
if bash "$BASE/deploy/pkg-guard.test.sh"; then
  pass "交付包静态守卫"
else
  fail "交付包静态守卫"
fi

echo ""
echo "▶ 33/38 密钥副本清理守卫 (只删副本不删正本/正本不可信时拒绝动手/死键要删/正本缺键要留 + deploy.sh 集成检查)"
if node "$BASE/unit/clean-secret-copies.test.cjs" "$ROOT"; then
  pass "密钥副本清理守卫"
else
  fail "密钥副本清理守卫"
fi

echo ""
echo "════════════════════════════════"
echo "  通过 $PASSED / 失败 $FAILED"
echo "════════════════════════════════"
[ "$FAILED" -eq 0 ]
