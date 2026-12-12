import {exportChat} from '../engine/export.mjs';
import {writeFile} from 'node:fs/promises';
const lines=Array.from({length:100},(_,i)=>`const item${i} = ${i}; // 分页代码 ${i}`).join('\n');
const conversation={title:'QuickAskAI 排版与分页验证',messages:[{role:'user',content:'请展示中文、公式、表格和长代码块。'},{role:'assistant',content:'## 公式\n\n行内公式 $E=mc^2$，以及独立公式：\n\n$$\n\\sum_{i=1}^{n} i = \\frac{n(n+1)}{2}\n$$\n\n| 内容 | 检查 |\n| --- | --- |\n| 中文字体 | 清晰可读 |\n| 分页代码 | 不横向截断 |\n\n```typescript\n'+lines+'\n```\n\n这段文字应该出现在代码块结束之后。'}]};
await exportChat({conversation,path:'.artifacts/export-layout.pdf',format:'pdf'});console.log('Export layout fixture generated.');
