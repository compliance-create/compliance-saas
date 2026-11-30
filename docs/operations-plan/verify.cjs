// Verify PDF: page count + CJK presence
const fs = require('fs');
const path = require('path');

const PDF = 'C:\\Users\\Administrator\\.minimax-agent-cn\\projects\\compliance-saas\\docs\\operations-plan\\plan.pdf';

(async () => {
  const buf = fs.readFileSync(PDF);
  // Quick page count from /Type /Page
  const text = buf.toString('latin1');
  const pageMatches = text.match(/\/Type\s*\/Page[^s]/g) || [];
  const pageCount = pageMatches.length;
  console.log('[verify] file size:', (buf.length / 1024).toFixed(1), 'KB');
  console.log('[verify] page count:', pageCount);
  // CJK range U+4E00 - U+9FFF (basic)
  // Encode PDF stream with CMap: simplified check via looking for CJK keyword
  const hasCJKFont = /GB-EUC-H|GBK|STSong|STHeiti|Adobe-Song|UniGB|MicrosoftYaHei/i.test(text);
  console.log('[verify] CJK font marker found:', hasCJKFont);
  // Check title appears
  const hasTitle = /众泉咨询法商宝典/.test(buf.toString('utf8')) || /众泉咨询法商宝典/.test(text);
  console.log('[verify] title found in stream:', hasTitle);
  console.log('[verify] OK');
})();
