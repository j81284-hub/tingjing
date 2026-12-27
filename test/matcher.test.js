// 執行：node --test
const test = require('node:test');
const assert = require('node:assert');
const fs = require('node:fs');
const path = require('node:path');
const { create } = require('../matcher.js');

const root = path.join(__dirname, '..');
const books = JSON.parse(fs.readFileSync(path.join(root, 'data', 'cuv.json'), 'utf8'));
const phon = JSON.parse(fs.readFileSync(path.join(root, 'data', 'phonetic.json'), 'utf8'));
const t0 = Date.now();
const m = create(books, phon);
const buildMs = Date.now() - t0;

const ref = (text) => { const r = m.find(text); return r ? m.refText(r.v1, r.v2) : null; };

test('資料完整', () => {
  assert.strictEqual(books.length, 66);
  assert.strictEqual(m.verses, 31104);
  assert.ok(m.tokens > 900000);
  assert.ok(buildMs < 5000, `建索引 ${buildMs} ms`);
});

test('實際聽寫的句子（簡體、同音錯字、缺字）', () => {
  assert.strictEqual(ref('少年人啊，我写信给你们，因为你们胜了那恶'), '約翰一書 2:13');
  assert.strictEqual(ref('用人教训你们，自由主的恩膏在凡事上教训你们。这恩膏是真的，不是假的。'), '約翰一書 2:27');
  assert.strictEqual(
    ref('那我出埃及和与你们立约的话，那时我的灵住在你们中间，你们不要惧怕。万军之耶和华如此说：过不多时，我必再一次震动天地，山海与旱地，我必震动万国，'),
    '哈該書 2:5–7');
});

test('常見經文', () => {
  assert.strictEqual(ref('耶和华是我的牧者我必不至缺乏'), '詩篇 23:1');
  assert.strictEqual(ref('神愛世人，甚至將他的獨生子賜給他們'), '約翰福音 3:16');
  assert.strictEqual(ref('起初神創造天地'), '創世記 1:1');
  assert.strictEqual(ref('太初有道道與神同在道就是神'), '約翰福音 1:1');
});

test('連續唸到下一段時，跟到新的經文', () => {
  const a = '耶和華是我的牧者，我必不致缺乏。他使我躺臥在青草地上，領我在可安歇的水邊。';
  const b = '我們曉得萬事都互相效力，叫愛神的人得益處';
  assert.strictEqual(ref(a), '詩篇 23:1–2');
  assert.strictEqual(ref(a + b), '羅馬書 8:28');
});

test('不是經文就不亂猜', () => {
  assert.strictEqual(ref('今天天氣很好我們下午一起去公園散步然後找地方吃晚餐'), null);
  assert.strictEqual(ref('請幫我把這份報告寄給王醫師並且安排下週二的會議'), null);
  assert.strictEqual(ref('你好'), null);
});

test('隨機抽 400 節，加入 15% 錯字仍能定位', () => {
  let seed = 20261227;
  const rnd = () => { seed = (seed * 1103515245 + 12345) & 0x7fffffff; return seed / 0x7fffffff; };
  const pool = '的一是了我不人在他有這個上們來到時大地為子中你說生國年著就那和要她出也得裡後自以會';
  let ok = 0, n = 0;
  while (n < 400) {
    const b = Math.floor(rnd() * 66);
    const c = Math.floor(rnd() * books[b].c.length);
    const v = Math.floor(rnd() * books[b].c[c].length);
    const txt = books[b].c[c][v].replace(/[^\u4e00-\u9fff]/g, '');
    if (txt.length < 18) continue;
    n++;
    const s = Math.floor(rnd() * (txt.length - 17));
    const chars = [...txt.slice(s, s + 24)];
    for (let i = 0; i < chars.length; i++) if (rnd() < 0.15) chars[i] = pool[Math.floor(rnd() * pool.length)];
    const r = m.find(chars.join(''));
    const target = m.viOf(b, c, v);
    if (r && ([r.v1, r.v2].some((x) => x === target) || (r.v1 <= target && target <= r.v2) ||
        r.alts.some((a) => a.v1 <= target && target <= a.v2))) ok++;
  }
  assert.ok(ok / n >= 0.93, `命中 ${ok}/${n}`);
});

test('語音模型分割檔與清單一致', () => {
  const crypto = require('node:crypto');
  const meta = JSON.parse(fs.readFileSync(path.join(root, 'asr', 'model.json'), 'utf8'));
  const h = crypto.createHash('sha256');
  let size = 0;
  for (const p of meta.parts) {
    const b = fs.readFileSync(path.join(root, 'asr', p.name));
    assert.strictEqual(b.length, p.size, p.name);
    assert.ok(b.length < 50 * 1024 * 1024, '每份要小於 50 MB');
    size += b.length; h.update(b);
  }
  assert.strictEqual(size, meta.remote_package_size);
  assert.strictEqual(meta.files[meta.files.length - 1].end, size);
  assert.strictEqual(h.digest('hex'), meta.sha256);
});

test('短句與重複出現的句子：依目前唸到的位置判斷', () => {
  const at = (name, c, v) => m.viOf(books.findIndex((b) => b.n === name), c - 1, v - 1);
  const refNear = (text, near) => { const r = m.find(text, { near }); return r ? m.refText(r.v1, r.v2) : null; };
  // 「你要謹慎」只有四個字，在聖經出現很多次；剛唸完申 8:10 時應該接到 8:11
  assert.strictEqual(refNear('你要谨慎', at('申命記', 8, 10)), '申命記 8:11');
  assert.strictEqual(m.find('你要谨慎', { near: at('申命記', 8, 10) }).byContext, true);
  // 「你吃得飽足」在申 8:10、8:12、11:15 都有
  assert.strictEqual(refNear('你吃得飽足', at('申命記', 8, 9)), '申命記 8:10');
  assert.strictEqual(refNear('你吃得飽足', at('申命記', 8, 11)), '申命記 8:12');
  assert.strictEqual(refNear('你吃得飽足', at('申命記', 11, 14)), '申命記 11:15');
  // 沒有上下文時仍然找得到，並列出其他可能
  const r = m.find('你要謹慎');
  assert.ok(r && r.alts.length > 0);
  // 上下文不能蓋過明確的經文：在申命記時唸約 3:16，仍然是約 3:16
  assert.strictEqual(refNear('神愛世人甚至將他的獨生子賜給他們', at('申命記', 8, 10)), '約翰福音 3:16');
  // 三個字以下不搜尋
  assert.strictEqual(m.find('要謹慎'), null);
});
