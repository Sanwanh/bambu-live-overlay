import { listPrinters, modelMatches } from './bambuddy.mjs';
import { printers } from '../dist/domain.mjs';

try {
  const items = await listPrinters();
  if (!items.length) console.log('Bambuddy 未回傳此金鑰可讀取的機台。');
  else console.table(items.map(({ id, name, model, is_active }) => ({
    ID: id, 名稱: name, 型號: model, 啟用: is_active === false ? '否' : '是'
  })));
  for (const { id, model } of printers) {
    const matches = items.filter((item) => item.is_active !== false && modelMatches(item.model, id));
    if (matches.length === 1) console.log('BAMBUDDY_' + id.toUpperCase() + '_ID=' + matches[0].id);
    if (matches.length > 1) console.log(model + ' 有多台，請核對上方機台名稱及 ID，再填入 .env。');
  }
} catch (error) {
  console.error(error.message);
  process.exitCode = 1;
}
