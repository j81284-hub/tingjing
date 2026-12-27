# 聽經找章節

唸出一段經文，自動顯示書卷章節，並把整章上下文中唸到的經節標出來。經文為和合本（1919，公版）。

## 怎麼運作

1. 語音轉文字：瀏覽器內建的語音辨識（`SpeechRecognition`，語言 `zh-TW`），或手機鍵盤的聽寫。
2. 比對（`matcher.js`）：每個字先換成「讀音分類」（去聲調拼音，繁簡同類，捲舌／前後鼻音合併），
   所以「自由／自有」這類同音錯字和簡體字都不影響；用二連音索引投票找候選位置，再做局部比對確認。
3. 顯示（`index.html`）：書卷章節、吻合程度、其他可能出處、整章經文與最近紀錄。

全部在裝置上執行，沒有後端；聲音與文字不會送到本站以外的伺服器（語音辨識本身由瀏覽器／系統提供）。

## 檔案

| 路徑 | 內容 |
| --- | --- |
| `index.html` | 介面 |
| `matcher.js` | 比對引擎（瀏覽器與 Node 共用） |
| `data/cuv.json` | 和合本經文，一卷一行 |
| `data/phonetic.json` | 字 → 讀音分類 |
| `sw.js`, `manifest.webmanifest`, `icons/` | 加到主畫面與離線使用（PWA） |
| `scripts/build-data.mjs` | 由原始經文重建 `data/` |
| `test/matcher.test.js` | 測試 |
| `.github/workflows/ci-cd.yml` | 測試與部署 |

## 本機執行

```bash
npm test          # 跑測試（不需安裝套件）
npm run serve     # http://localhost:8080
```

## 版本控制與部署（Git → GitHub Actions → GitHub Pages）

```bash
git remote add origin git@github.com:<帳號>/tingjing.git
git push -u origin main
```

接著到 GitHub 的 repo：Settings → Pages → Source 選 **GitHub Actions**。之後流程是：

- 開 PR 或 push：自動跑測試。
- 合併到 `main` 且測試通過：自動部署到 `https://<帳號>.github.io/tingjing/`。
- 每次部署會換新的離線快取版本，手機上的舊版下次開啟就更新。

手機用 Safari 或 Chrome 開啟網址，選「加入主畫面」，就像一般 app；第一次按「聆聽」時允許麥克風。

## 重建經文資料

```bash
npm install
curl -LO https://raw.githubusercontent.com/scrollmapper/bible_databases/master/formats/json/ChiUn.json
npm run build:data -- ChiUn.json
```

## 已知限制

- iPhone 的語音辨識停頓幾秒會自動結束，程式會自動重新開始，偶爾會漏掉銜接處的一兩個字。
- 太短或聖經中重複出現的句子（例如「耶和華如此說」）會列出多個可能出處。
- 只收錄和合本；其他譯本的唸法差異大時可能對不到。
