// 產生 data/cuv.json（和合本經文）與 data/phonetic.json（字 → 讀音分類）
// 用法：node scripts/build-data.mjs <ChiUn.json 路徑>
// 經文來源：scrollmapper/bible_databases 的 ChiUn（和合本繁體，1919，公版）
//   https://raw.githubusercontent.com/scrollmapper/bible_databases/master/formats/json/ChiUn.json
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { pinyin } from 'pinyin-pro';
import * as OpenCC from 'opencc-js';

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const src = process.argv[2];
if (!src) { console.error('請給 ChiUn.json 的路徑'); process.exit(1); }

const BOOKS = [
  ['創世記','創'],['出埃及記','出'],['利未記','利'],['民數記','民'],['申命記','申'],['約書亞記','書'],
  ['士師記','士'],['路得記','得'],['撒母耳記上','撒上'],['撒母耳記下','撒下'],['列王紀上','王上'],
  ['列王紀下','王下'],['歷代志上','代上'],['歷代志下','代下'],['以斯拉記','拉'],['尼希米記','尼'],
  ['以斯帖記','斯'],['約伯記','伯'],['詩篇','詩'],['箴言','箴'],['傳道書','傳'],['雅歌','歌'],
  ['以賽亞書','賽'],['耶利米書','耶'],['耶利米哀歌','哀'],['以西結書','結'],['但以理書','但'],
  ['何西阿書','何'],['約珥書','珥'],['阿摩司書','摩'],['俄巴底亞書','俄'],['約拿書','拿'],
  ['彌迦書','彌'],['那鴻書','鴻'],['哈巴谷書','哈'],['西番雅書','番'],['哈該書','該'],
  ['撒迦利亞書','亞'],['瑪拉基書','瑪'],
  ['馬太福音','太'],['馬可福音','可'],['路加福音','路'],['約翰福音','約'],['使徒行傳','徒'],
  ['羅馬書','羅'],['哥林多前書','林前'],['哥林多後書','林後'],['加拉太書','加'],['以弗所書','弗'],
  ['腓立比書','腓'],['歌羅西書','西'],['帖撒羅尼迦前書','帖前'],['帖撒羅尼迦後書','帖後'],
  ['提摩太前書','提前'],['提摩太後書','提後'],['提多書','多'],['腓利門書','門'],['希伯來書','來'],
  ['雅各書','雅'],['彼得前書','彼前'],['彼得後書','彼後'],['約翰一書','約一'],['約翰二書','約二'],
  ['約翰三書','約三'],['猶大書','猶'],['啟示錄','啟'],
];

const raw = JSON.parse(fs.readFileSync(src, 'utf8'));
if (raw.books.length !== 66) throw new Error('書卷數不是 66');

// 清理：原檔以空白分詞，並夾雜少數拉丁字母／數字雜訊
const clean = (t) => t.replace(/[\sA-Za-z0-9]/g, '').replace(/﹞/g, '');

let verses = 0;
const lines = raw.books.map((b, i) => {
  const chapters = b.chapters.map((c) => c.verses.map((v) => { verses++; return clean(v.text); }));
  return JSON.stringify({ n: BOOKS[i][0], a: BOOKS[i][1], c: chapters });
});
fs.mkdirSync(path.join(root, 'data'), { recursive: true });
fs.writeFileSync(path.join(root, 'data', 'cuv.json'), '[\n' + lines.join(',\n') + '\n]\n');

// 讀音分類：先轉簡體（讓繁簡同類），取預設讀音、去聲調，再合併常見混淆音
const t2s = OpenCC.Converter({ from: 'tw', to: 'cn' });
const loose = (py) => py
  .replace(/^zh/, 'z').replace(/^ch/, 'c').replace(/^sh/, 's')
  .replace(/ing$/, 'in').replace(/eng$/, 'en');
const groups = new Map();
let mapped = 0;
for (let cp = 0x4e00; cp <= 0x9fff; cp++) {
  const ch = String.fromCodePoint(cp);
  let s = t2s(ch);
  if ([...s].length !== 1) s = ch;
  const py = pinyin(s, { toneType: 'none', type: 'array', multiple: false })[0];
  if (!py || !/^[a-zü]+$/.test(py)) continue;
  const key = loose(py);
  groups.set(key, (groups.get(key) || '') + ch);
  mapped++;
}
const phon = Object.fromEntries([...groups.entries()].sort());
fs.writeFileSync(path.join(root, 'data', 'phonetic.json'), JSON.stringify(phon));
console.log(`經文 ${verses} 節；讀音分類 ${groups.size} 類、${mapped} 字`);
