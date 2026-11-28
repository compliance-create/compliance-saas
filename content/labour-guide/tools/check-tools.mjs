import fs from 'node:fs';
import path from 'node:path';

const DATA = path.resolve(process.argv[2] || '../data');
const chapters = JSON.parse(fs.readFileSync(path.join(DATA, 'chapters.json'), 'utf8'));
const tools = chapters.flatMap((c) => c.tools.map((t) => ({ ...t, id: c.id })));

// 书里「实用工具索引」权威清单(PDF 第 19-20 页)
const INDEX = [
  '招聘广告', '录用意向告知书', '员工背景调查表', '录用通知书', '录用条件确认函',
  '试用期管理制度', '员工信息登记表', '实际用工确认单', '订立书面劳动合同通知书',
  '终止劳动关系通知书', '劳动合同补充协议(重要条款展示)', '调岗调薪通知书',
  '劳动合同变更协议书', '续订劳动合同通知书', '续延劳动合同通知书', '薪资结构确认单',
  '工资表', '薪资支付情况确认单', '工时制度确认单', '加班申请单', '加班确认单',
  '带薪年休假核定确认单(入职)', '带薪年休假核定确认单(离职)', '病假管理制度',
  '医疗期满复工通知书', '女职工三期确认单', '保密协议', '竞业限制协议',
  '解除(终止)竞业限制义务通知书', '履行竞业限制义务通知书', '专项培训管理制度',
  '专项培训协议', '限期提交缴纳社会保险材料通知书', '公司规章制度民主讨论、协商会议纪要',
  '公司规章制度审核和确定会议纪要', '规章制度告知确认书', '规章制度培训记录表',
  '规章制度考试试卷', '奖惩管理制度', '解除劳动合同协议书', '辞职申请书',
  '离职面谈表', '离职交接会签表', '违规确认单', '违规情况申诉单', '调岗调薪通知书',
  '解除劳动合同通知书(员工)', '解除劳动合同通知书(工会)', '续订劳动合同征询意见函',
  '终止劳动合同通知书', '用人单位经济性裁员情况报告表', '解除(终止)劳动合同证明书',
  '退休返聘协议', '在校生实习协议', '非全日制劳动合同', '派驻人员身份确认单',
];

const norm = (s) => s.replace(/[\s　]/g, '').replace(/[()]/g, '');
const flat = tools.map((t) => norm(t.title));

console.log('=== 工具覆盖率(对书内索引) ===');
let covered = 0;
const missing = [];
for (const name of INDEX) {
  const n = norm(name);
  if (flat.some((f) => f.includes(n))) covered++;
  else missing.push(name);
}
console.log(`索引 ${INDEX.length} 项, 命中 ${covered}, 缺失 ${missing.length}`);
if (missing.length) console.log('缺失:', missing.join(', '));

console.log('\n=== 抽取到但索引里没有的 ===');
const extra = tools.filter((t) => {
  const f = norm(t.title);
  return !INDEX.some((n) => norm(n).includes(f) || f.includes(norm(n)));
});
console.log(extra.length ? extra.map((t) => `${t.title}[${t.id}]`).join(', ') : '(无)');

console.log('\n=== 范本正文完整性 ===');
console.log('有范本正文:', tools.filter((t) => t.template && t.template.length > 20).length, '/', tools.length);
console.log('有【说明】:', tools.filter((t) => t.fields['说明']).length, '/', tools.length);
console.log('有【法律风险】:', tools.filter((t) => t.fields['法律风险']).length, '/', tools.length);
console.log('有【适用】:', tools.filter((t) => t.fields['适用']).length, '/', tools.length);
console.log('有【基本要素】:', tools.filter((t) => t.fields['基本要素']).length, '/', tools.length);
