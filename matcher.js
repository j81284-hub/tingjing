// 經文比對引擎：把聽寫文字（可能有同音錯字、簡體字、漏字）對回和合本的書卷章節。
// 做法：每個字先換成「讀音分類」→ 用二連音索引投票找出候選位置 → 局部比對（Smith-Waterman）確認。
// 瀏覽器與 Node 都能載入（Node 用於測試）。
(function (root, factory) {
  if (typeof module === 'object' && module.exports) module.exports = factory();
  else root.VerseMatcher = factory();
})(typeof self !== 'undefined' ? self : this, function () {
  'use strict';

  var BUCKET = 4;            // 投票時每 16 個位置併成一格，容許少量漏字／多字
  var OFF = 512;             // 讓對角線編號不為負
  var SCALES = [14, 28, 56]; // 先看最近幾個字，不夠明確再往前多看
  var MAX_Q = 300;           // 最多回看多少個字來標出整段範圍

  function create(books, phon) {
    // 字 → 讀音分類編號（0 代表不是可比對的字，例如標點）
    var keys = Object.keys(phon);
    var K1 = keys.length + 1;
    var cls = new Uint16Array(65536);
    keys.forEach(function (k, i) {
      var s = phon[k];
      for (var j = 0; j < s.length; j++) cls[s.charCodeAt(j)] = i + 1;
    });

    // 全本聖經串成一條讀音序列 T，並記下每節的起點
    var N = 0, nv = 0, b, c, v, j, t;
    for (b = 0; b < books.length; b++)
      for (c = 0; c < books[b].c.length; c++)
        for (v = 0; v < books[b].c[c].length; v++) {
          nv++;
          t = books[b].c[c][v];
          for (j = 0; j < t.length; j++) if (cls[t.charCodeAt(j)]) N++;
        }
    var T = new Uint16Array(N);
    var vstart = new Uint32Array(nv + 1);
    var vb = new Uint8Array(nv), vc = new Uint8Array(nv), vn = new Uint8Array(nv);
    var chStart = [];
    var pos = 0, vi = 0, k;
    for (b = 0; b < books.length; b++) {
      chStart.push([]);
      for (c = 0; c < books[b].c.length; c++) {
        chStart[b].push(vi);
        for (v = 0; v < books[b].c[c].length; v++) {
          vstart[vi] = pos; vb[vi] = b; vc[vi] = c; vn[vi] = v; vi++;
          t = books[b].c[c][v];
          for (j = 0; j < t.length; j++) { k = cls[t.charCodeAt(j)]; if (k) T[pos++] = k; }
        }
      }
    }
    vstart[nv] = N;

    // 二連音倒排索引（CSR）
    var start = new Uint32Array(K1 * K1 + 1);
    var i;
    for (i = 0; i < N - 1; i++) start[T[i] * K1 + T[i + 1] + 1]++;
    for (i = 0; i < K1 * K1; i++) start[i + 1] += start[i];
    var fill = start.slice(0, K1 * K1);
    var post = new Uint32Array(Math.max(N - 1, 0));
    for (i = 0; i < N - 1; i++) post[fill[T[i] * K1 + T[i + 1]]++] = i;

    var votes = new Float32Array(((N + OFF) >> BUCKET) + 4);

    function tokenize(text) {
      var out = [];
      for (var x = 0; x < text.length; x++) { var id = cls[text.charCodeAt(x)]; if (id) out.push(id); }
      return out.length > MAX_Q ? out.slice(out.length - MAX_Q) : out;
    }

    function verseOf(p) { // 位置 p 落在哪一節
      var lo = 0, hi = nv - 1;
      while (lo < hi) { var mid = (lo + hi + 1) >> 1; if (vstart[mid] <= p) lo = mid; else hi = mid - 1; }
      return lo;
    }

    // 局部比對：q[q0..q0+m) 對 T[ws..we)，回傳最佳片段
    function sw(q, q0, m, ws, we) {
      var W = we - ws;
      var pH = new Int32Array(W + 1), cH = new Int32Array(W + 1);
      var pO = new Int32Array(W + 1), cO = new Int32Array(W + 1);
      var pQ = new Int32Array(W + 1), cQ = new Int32Array(W + 1);
      var best = 0, bi = 0, bj = 0, bo = 0, bq = 0, tmp;
      for (var a = 1; a <= m; a++) {
        var qa = q[q0 + a - 1];
        cH[0] = 0;
        for (var d = 1; d <= W; d++) {
          var h = pH[d - 1] + (qa === T[ws + d - 1] ? 2 : -1);
          var o = pH[d - 1] > 0 ? pO[d - 1] : d - 1;
          var oq = pH[d - 1] > 0 ? pQ[d - 1] : a - 1;
          var up = pH[d] - 2;
          if (up > h) { h = up; o = pO[d]; oq = pQ[d]; }
          var lf = cH[d - 1] - 2;
          if (lf > h) { h = lf; o = cO[d - 1]; oq = cQ[d - 1]; }
          if (h <= 0) { h = 0; }
          cH[d] = h; cO[d] = o; cQ[d] = oq;
          if (h > best) { best = h; bi = a; bj = d; bo = o; bq = oq; }
        }
        tmp = pH; pH = cH; cH = tmp;
        tmp = pO; pO = cO; cO = tmp;
        tmp = pQ; pQ = cQ; cQ = tmp;
      }
      return { score: best, cs: ws + bo, ce: ws + bj, qs: q0 + bq, qe: q0 + bi };
    }

    // 由已確認的終點 (qe, ce) 往前延伸，找出這段話從哪裡開始
    function extendBack(q, qe, ce) {
      var m = qe, W = Math.min(ce, qe + 30);
      if (m === 0 || W === 0) return { qs: qe, cs: ce };
      var pH = new Int32Array(W + 1), cH = new Int32Array(W + 1), tmp;
      var best = 0, bi = 0, bj = 0, d;
      for (d = 0; d <= W; d++) pH[d] = -2 * d;
      for (var a = 1; a <= m; a++) {
        var qa = q[qe - a];
        cH[0] = -2 * a;
        var rowMax = cH[0];
        for (d = 1; d <= W; d++) {
          var h = pH[d - 1] + (qa === T[ce - d] ? 2 : -1);
          if (pH[d] - 2 > h) h = pH[d] - 2;
          if (cH[d - 1] - 2 > h) h = cH[d - 1] - 2;
          cH[d] = h;
          if (h > rowMax) rowMax = h;
          if (h >= best && qa === T[ce - d]) { best = h; bi = a; bj = d; }
        }
        if (rowMax < best - 12) break; // 已經離題太遠，不再往前
        tmp = pH; pH = cH; cH = tmp;
      }
      return { qs: qe - bi, cs: ce - bj };
    }

    // 用 q[q0..q0+m) 找候選位置，依分數由高到低
    function locate(q, q0, m) {
      var touched = [], a, p, e, key, w, bk;
      for (a = 0; a < m - 1; a++) {
        key = q[q0 + a] * K1 + q[q0 + a + 1];
        p = start[key]; e = start[key + 1];
        if (e === p) continue;
        w = Math.log(N / (e - p));
        for (; p < e; p++) {
          bk = (post[p] - a + OFF) >> BUCKET;
          if (votes[bk] === 0) touched.push(bk);
          votes[bk] += w;
        }
      }
      // 短句常在聖經出現很多次，候選要多留一些，才列得出其他可能的出處
      var top = [], KEEP = m <= 8 ? 48 : 12;
      for (a = 0; a < touched.length; a++) {
        bk = touched[a];
        var s = votes[bk] + Math.max(bk > 0 ? votes[bk - 1] : 0, votes[bk + 1]);
        if (top.length < KEEP || s > top[top.length - 1].s) {
          var x = top.length;
          top.push({ s: s, b: bk });
          while (x > 0 && top[x - 1].s < s) { top[x] = top[x - 1]; x--; }
          top[x] = { s: s, b: bk };
          if (top.length > KEEP) top.pop();
        }
      }
      for (a = 0; a < touched.length; a++) votes[touched[a]] = 0;

      var out = [];
      for (a = 0; a < top.length; a++) {
        var B = (top[a].b << BUCKET) - OFF;
        var ws = Math.max(0, B - 22), we = Math.min(N, B + 37 + m);
        if (we - ws < 2) continue;
        var r = sw(q, q0, m, ws, we);
        if (r.score <= 0) continue;
        var dup = false;
        for (var y = 0; y < out.length; y++)
          if (r.cs < out[y].ce && out[y].cs < r.ce) { dup = true; if (r.score > out[y].score) out[y] = r; break; }
        if (!dup) out.push(r);
      }
      out.sort(function (m1, m2) { return m2.score - m1.score; });
      return out;
    }

    // 主要入口：給一段文字，回傳最可能的經文範圍；找不到回傳 null。
    // opts.near：目前唸到的經節（全書節序）。同一句話在聖經出現多次時，優先選接在它附近的那一處。
    function find(text, opts) {
      var near = opts && typeof opts.near === 'number' && opts.near >= 0 ? Math.min(opts.near, nv - 1) : -1;
      var q = tokenize(text), m = q.length;
      if (m < 4) return null;
      var pick = null;
      for (var si = 0; si < SCALES.length; si++) {
        var len = Math.min(SCALES[si], m);
        var cands = locate(q, m - len, len);
        if (cands.length) {
          var best = cands[0];
          var second = cands.length > 1 ? cands[1].score : 0;
          var ratio = best.score / (2 * len);
          var cur = { best: best, cands: cands, len: len, ratio: ratio };
          if (ratio >= 0.6 && best.score >= 14 && second < 0.8 * best.score) { pick = cur; break; }
          if (!pick || best.score > pick.best.score) pick = cur;
        }
        if (len === m) break;
      }

      // 在目前位置附近直接比對一次：先看從這一節往後 40 節（通常是接著唸），再看前 3 節
      var byContext = false;
      if (near >= 0) {
        var nlen = pick ? pick.len : Math.min(m, SCALES[1]);
        var mid = vstart[near], lo = vstart[Math.max(0, near - 3)], hi = vstart[Math.min(nv, near + 40)];
        var nc = hi - mid > 2 ? sw(q, m - nlen, nlen, mid, hi) : null;
        if (mid - lo > 2) { var back = sw(q, m - nlen, nlen, lo, mid); if (!nc || back.score > nc.score) nc = back; }
        if (nc) {
          if (nc.score > 0 && (!pick || nc.score >= 0.9 * pick.best.score)) {
            var others = [];
            if (pick) for (var y = 0; y < pick.cands.length; y++) {
              var c0 = pick.cands[y];
              if (!(c0.cs < nc.ce && nc.cs < c0.ce)) others.push(c0);
            }
            byContext = others.length > 0 && others[0].score >= 0.9 * nc.score;
            pick = { best: nc, cands: [nc].concat(others), len: nlen, ratio: nc.score / (2 * nlen) };
          }
        }
      }
      if (!pick) return null;
      if (pick.best.score < Math.max(m < 5 ? 8 : 9, 0.6 * pick.len)) return null;

      var bst = pick.best;
      var ext = extendBack(q, bst.qe, bst.ce);
      var cs = Math.min(ext.cs, bst.cs);
      var alts = [];
      for (var z = 1; z < pick.cands.length && alts.length < 4; z++) {
        var cd = pick.cands[z];
        if (cd.score < 0.8 * bst.score) break;
        alts.push({ v1: verseOf(cd.cs), v2: verseOf(cd.ce - 1), score: cd.score });
      }
      return {
        v1: verseOf(cs), v2: verseOf(bst.ce - 1),
        score: bst.score, ratio: Math.min(1, pick.ratio),
        heard: bst.ce - cs, alts: alts, byContext: byContext
      };
    }

    function info(viIdx) { return { b: vb[viIdx], c: vc[viIdx], v: vn[viIdx] }; }
    function viOf(bk, ch, vs) { return chStart[bk][ch] + vs; }

    // 參照文字，例如「約翰一書 2:13–14」；short 用書卷簡稱
    function refText(v1, v2, short) {
      var a = info(v1), z = info(v2);
      var name = short ? books[a.b].a : books[a.b].n;
      var s = name + ' ' + (a.c + 1) + ':' + (a.v + 1);
      if (v2 === v1) return s;
      if (z.b === a.b && z.c === a.c) return s + '–' + (z.v + 1);
      if (z.b === a.b) return s + '–' + (z.c + 1) + ':' + (z.v + 1);
      return s + '–' + (short ? books[z.b].a : books[z.b].n) + ' ' + (z.c + 1) + ':' + (z.v + 1);
    }

    return { find: find, info: info, viOf: viOf, refText: refText, verses: nv, tokens: N };
  }

  return { create: create };
});
