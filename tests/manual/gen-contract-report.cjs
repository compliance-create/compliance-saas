// 生成一份合同审核报告样例, 供 Excel COM 验证格式是否正确落地
const fs = require('fs');
const path = require('path');
const Module = require('module');

const OUT = process.argv[2];
const TARGET = process.argv[3];

// 让 @/lib/xxx 解析到编译产物
const origResolve = Module._resolveFilename;
Module._resolveFilename = function (request, ...args) {
  if (request.startsWith('@/lib/')) {
    const rel = request.slice('@/lib/'.length).replace(/\.ts$/, '');
    request = path.join(OUT, rel.replace(/\//g, path.sep) + '.js');
  }
  return origResolve.call(this, request, ...args);
};

const { generateReviewReportXlsx, generateBatchReviewXlsx } = require(
  path.join(OUT, 'contract-export', 'excel.js'),
);

const base = {
  contractName: '劳动合同(测试版).docx',
  contractText: '本合同全文',
  reviewDate: new Date('2026-11-14T00:00:00Z'),
  reviewer: '众泉AI合同审核',
  bottomLine: '存在 2 处高风险',
  overallRating: 'YELLOW',
};

const risks = [
  {
    category: '劳动合同期限',
    title: '未约定试用期工资',
    severity: 'HIGH',
    description: '试用期工资不得低于本单位相同岗位最低档工资的80%',
    originalText: '甲方有权随时解除本合同，乙方应无条件服从。',
    revisedText: '任何一方解除本合同，应提前三十日以书面形式通知对方。',
    suggestion: '原条款显失公平，且未履行法定的通知义务',
    legalBasis: '《劳动合同法》第三十九条',
    action: 'MODIFY',
  },
  {
    category: '保密条款',
    title: '缺少保密期限',
    severity: 'MID',
    description: '保密义务应约定期限与范围',
    originalText: '乙方对甲方商业秘密承担保密义务。',
    revisedText: '乙方对甲方商业秘密承担保密义务，保密期限为劳动关系存续期间及终止后两年。',
    suggestion: '补充保密期限，便于举证',
    legalBasis: '《反不正当竞争法》第九条',
    action: 'MODIFY',
  },
  {
    category: '违约金',
    title: '新增违约金条款',
    severity: 'LOW',
    description: '培训服务期违约金',
    originalText: '',
    revisedText: '乙方违反培训服务期约定的，应向甲方支付违约金人民币五万元。',
    suggestion: '建议结合实际培训费用设定',
    legalBasis: '《劳动合同法》第二十二条',
    action: 'ADD',
  },
  {
    category: '竞业限制',
    title: '删除过长竞业限制',
    severity: 'HIGH',
    description: '竞业限制期限不得超过二年',
    originalText: '乙方离职后五年内不得在与甲方有竞争关系的单位任职。',
    revisedText: '',
    suggestion: '五年超过法定上限二年',
    legalBasis: '《劳动合同法》第二十四条',
    action: 'DELETE',
  },
];

(async () => {
  const buf = await generateReviewReportXlsx({ ...base, risks });
  fs.writeFileSync(TARGET, buf);
  console.log('单份报告已生成:', TARGET, buf.length, 'bytes');

  const buf2 = await generateBatchReviewXlsx([
    { name: '劳动合同(测试版).docx', input: { ...base, risks } },
    { name: '劳动合同(测试版).docx', input: { ...base, risks } },
    { name: '服务协议.docx', input: { ...base, contractName: '服务协议.docx', risks: risks.slice(0, 1) } },
  ]);
  const t2 = TARGET.replace(/\.xlsx$/, '-batch.xlsx');
  fs.writeFileSync(t2, buf2);
  console.log('批量报告已生成:', t2, buf2.length, 'bytes');
})().catch((e) => {
  console.error(e);
  process.exit(1);
});
