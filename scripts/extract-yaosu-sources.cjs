// scripts/extract-yaosu-sources.cjs
// 读取桌面上 7 大类要素式诉状 docx, 提取文本, 输出 yaosu-sources.json
// 用法: node scripts/extract-yaosu-sources.cjs
// 输出: scripts/yaosu-sources.json (含 63 个 { category, subCategory, name, slug, sourceText })

const fs = require('fs');
const path = require('path');
const mammoth = require('mammoth');

const DESKTOP = 'C:\\Users\\Administrator\\Desktop';

// 七大类目录配置
const CATEGORIES = [
  {
    key: 'civil',
    subCategory: '民商事',
    dir: '民商事要素式起诉状',
    icon: 'ScrollText',
  },
  {
    key: 'admin',
    subCategory: '行政',
    dir: '行政诉讼诉状',
    icon: 'FileSignature',
  },
  {
    key: 'criminal',
    subCategory: '刑事附带民事',
    dir: '刑事（附带民事）',
    icon: 'AlertTriangle',
  },
  {
    key: 'ip',
    subCategory: '知识产权',
    dir: '知识产权诉状',
    icon: 'Sparkles',
  },
  {
    key: 'maritime',
    subCategory: '海事',
    dir: '海事纠纷诉状',
    icon: 'Anchor',
  },
  {
    key: 'environmental',
    subCategory: '环境资源',
    dir: '环境资源类诉状',
    icon: 'Leaf',
  },
  {
    key: 'execution',
    subCategory: '执行',
    dir: '执行类诉状',
    icon: 'Gavel',
  },
];

// 从文件名提取案由名 (去掉后缀 + "民事起诉状" / "行政起诉状" 等)
function extractNameFromFilename(filename) {
  return filename
    .replace(/\.docx?$/i, '')
    .replace(/(民事|行政|刑事)?(起诉状|答辩状|申请书|反诉状|上诉状|申诉状)$/, '')
    .replace(/（.*?）$/, '') // 去掉括号注释
    .trim();
}

// 从案由名生成 slug (不依赖 pinyin, 直接用 category + 编号)
function makeSlug(category, order, name) {
  return `${category}-${order}-${name.replace(/[^\u4e00-\u9fa5a-zA-Z0-9]/g, '').toLowerCase()}`;
}

async function main() {
  const results = [];
  let orderIndex = 0;

  for (const cat of CATEGORIES) {
    const dirPath = path.join(DESKTOP, cat.dir);
    if (!fs.existsSync(dirPath)) {
      console.error('SKIP (no dir):', dirPath);
      continue;
    }
    const files = fs.readdirSync(dirPath).filter((f) => /\.docx?$/i.test(f));
    console.log(`\n=== ${cat.subCategory} (${cat.key}) - ${files.length} 个 ===`);

    let catOrder = 0;
    for (const file of files) {
      const filePath = path.join(dirPath, file);
      const name = extractNameFromFilename(file);
      let sourceText = '';
      try {
        const buffer = fs.readFileSync(filePath);
        const result = await mammoth.extractRawText({ buffer });
        sourceText = result.value;
      } catch (e) {
        console.error('  FAIL:', file, e.message);
        continue;
      }
      if (!sourceText || sourceText.length < 100) {
        console.error('  EMPTY:', file);
        continue;
      }
      const slug = makeSlug(cat.key, catOrder, name);
      results.push({
        category: cat.key,
        subCategory: cat.subCategory,
        name,
        slug,
        description: `基于最高人民法院要素式诉状标准 - ${cat.subCategory} - ${name}`,
        iconName: cat.icon,
        orderIndex: catOrder,
        sourceTextLength: sourceText.length,
        sourceText, // 完整文本, 用于 prompt 参考
      });
      console.log(`  ✓ ${name} (${sourceText.length} 字)`);
      catOrder++;
    }
  }

  // 输出 JSON
  const outPath = path.join(__dirname, 'yaosu-sources.json');
  fs.writeFileSync(outPath, JSON.stringify(results, null, 2), 'utf8');
  console.log(`\n\n=== 完成 ===`);
  console.log(`总计: ${results.length} 个模板`);
  console.log(`输出: ${outPath}`);
}

main().catch((e) => {
  console.error(e);
  process.exit(1);
});
