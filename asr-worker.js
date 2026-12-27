// 本機語音辨識（在手機上執行，聲音不離開裝置）
// 主頁面把麥克風的原始聲音送進來 → 轉成 16 kHz → 自動增益 → 人聲偵測（Silero VAD）
// → 中文語音模型（sherpa-onnx Zipformer CTC）→ 把辨識文字送回主頁面。
'use strict';

var BASE = 'asr/';
var ASR_CACHE = 'tingjing-asr-1';   // 模型快取，重新部署時不清除
var RATE = 16000;

var vad = null, vs = null, rec = null, ready = false;
var speaking = false, lastPartial = 0, lastLevel = 0;

function post(m) { self.postMessage(m); }
function fail(err) { ready = false; post({ type: 'error', message: String((err && err.message) || err) }); }

self.onmessage = function (e) {
  var m = e.data;
  if (m.type === 'init') init();
  else if (m.type === 'audio') { if (ready) { try { onAudio(m.sr, m.samples, m.t); } catch (err) { fail(err); } } }
  else if (m.type === 'stop') { if (ready) { try { finish(); } catch (err) { fail(err); } } }
};

/* ---------- 載入模型 ---------- */
async function init() {
  try {
    var meta = await (await fetch(BASE + 'model.json')).json();
    var total = meta.remote_package_size;
    var buf = new Uint8Array(total);
    var cache = null;
    try { cache = await caches.open(ASR_CACHE); } catch (e) { cache = null; }
    var loaded = 0, lastPost = 0;
    for (var i = 0; i < meta.parts.length; i++) {
      var url = BASE + meta.parts[i].name;
      var res = cache ? await cache.match(url) : null;
      if (!res) {
        res = await fetch(url);
        if (!res.ok) throw new Error('模型下載失敗（' + res.status + '）');
        if (cache) cache.put(url, res.clone()).catch(function () {});
      }
      var reader = res.body.getReader();
      for (;;) {
        var r = await reader.read();
        if (r.done) break;
        if (loaded + r.value.length > total) throw new Error('模型檔大小不符');
        buf.set(r.value, loaded); loaded += r.value.length;
        var now = Date.now();
        if (now - lastPost > 150) { lastPost = now; post({ type: 'progress', loaded: loaded, total: total }); }
      }
    }
    if (loaded !== total) throw new Error('模型檔不完整，請重新整理頁面再試');
    post({ type: 'progress', loaded: total, total: total, starting: true });

    self.Module = {
      tjPackage: { files: meta.files, remote_package_size: total },
      getPreloadedPackage: function () { return buf.buffer; },
      locateFile: function (p) { return BASE + p; },
      setStatus: function () {},
      print: function () {},
      printErr: function () {},
      onAbort: function (what) { fail('語音模型執行失敗：' + what); },
      onRuntimeInitialized: setup,
    };
    importScripts(BASE + 'sherpa-onnx-online-stream.js', BASE + 'sherpa-onnx-asr.js',
                  BASE + 'sherpa-onnx-vad.js', BASE + 'sherpa-onnx-wasm-main-vad-asr.js');
  } catch (err) { fail(err); }
}

function setup() {
  try {
    var M = self.Module;
    vad = globalThis[Symbol.for('sherpaOnnx.createVad')](M, {
      // 門檻調低、限制每段最長 8 秒：遠處的聲音比較小、講道常常不太停頓
      sileroVad: { model: './silero_vad.onnx', threshold: 0.35, minSilenceDuration: 0.35,
                   minSpeechDuration: 0.25, maxSpeechDuration: 8, windowSize: 512 },
      tenVad: { model: '' }, fireRedVad: { model: '' },
      sampleRate: RATE, numThreads: 1, provider: 'cpu', debug: 0, bufferSizeInSeconds: 30,
    });
    vs = vad.createStream();
    rec = new globalThis[Symbol.for('sherpaOnnx.OfflineRecognizer')]({
      modelConfig: { debug: 0, tokens: './tokens.txt', numThreads: 1, provider: 'cpu',
                     zipformerCtc: { model: './zipformer-ctc.onnx' } },
    }, M);
    ready = true;
    post({ type: 'ready' });
  } catch (err) { fail(err); }
}

/* ---------- 聲音前處理 ---------- */
var rsPos = 0;
function resample(inp, sr) {            // 任意取樣率 → 16 kHz（方框濾波 + 抽樣）
  if (sr === RATE) return inp;
  var ratio = sr / RATE, k = Math.max(1, Math.round(ratio)), n = inp.length;
  var out = new Float32Array(Math.ceil((n - rsPos) / ratio) + 1), o = 0, pos = rsPos;
  while (pos < n) {
    var i = Math.floor(pos), s = 0, c = 0;
    for (var j = i; j < i + k && j < n; j++) { s += inp[j]; c++; }
    out[o++] = s / c; pos += ratio;
  }
  rsPos = pos - n;
  return out.subarray(0, o);
}

var env = 0.05;
function agc(x) {                       // 自動增益：把遠處的小聲音放大到模型習慣的音量
  var peak = 0, i;
  for (i = 0; i < x.length; i++) { var a = x[i] < 0 ? -x[i] : x[i]; if (a > peak) peak = a; }
  env = Math.max(peak, env * Math.pow(0.5, x.length / RATE / 3), 1e-4);  // 峰值包絡，約 3 秒半衰
  var g = Math.min(40, Math.max(1, 0.5 / env));
  if (g !== 1) for (i = 0; i < x.length; i++) { var v = x[i] * g; x[i] = v > 1 ? 1 : (v < -1 ? -1 : v); }
  return peak;
}

/* ---------- 辨識 ---------- */
function decode(samples, isFinal) {
  if (samples.length < RATE * 0.3) return;
  var st = rec.createStream();
  st.acceptWaveform(RATE, samples);
  rec.decode(st);
  var text = (rec.getResult(st).text || '').replace(/\s+/g, '');
  st.free();
  post({ type: isFinal ? 'final' : 'partial', text: text });
}

function drain() {
  while (vad.isReady(vs)) {
    vad.process(vs);
    var det = vad.isDetected(vs);
    if (det !== speaking) { speaking = det; post({ type: 'speech', on: det }); lastPartial = Date.now(); }
    while (!vad.isEmpty(vs)) {
      var seg = vad.front(vs);
      vad.pop(vs);
      decode(seg.samples, true);
    }
  }
}

function onAudio(sr, raw, sentAt) {
  var x = resample(raw, sr);
  if (!x.length) return;
  x = new Float32Array(x);              // 複製一份，避免改到共用緩衝
  var peak = agc(x);
  var now = Date.now();
  if (now - lastLevel > 120) { lastLevel = now; post({ type: 'level', peak: peak }); }
  vs.acceptWaveform(RATE, x);
  drain();
  // 一段話還沒講完時，每隔一陣子先辨識目前聽到的部分，讓章節早點出現
  var behind = sentAt ? Date.now() - sentAt : 0;
  if (speaking && behind < 1500 && Date.now() - lastPartial > 1300) {
    var cur = vad.currentSegment(vs);
    if (cur.samples.length > RATE * 1.2) decode(cur.samples, false);
    lastPartial = Date.now();
  }
}

function finish() {                     // 停止聆聽：把還沒送出的最後一段辨識完
  vad.flush(vs);
  while (!vad.isEmpty(vs)) { var seg = vad.front(vs); vad.pop(vs); decode(seg.samples, true); }
  vad.reset(vs);
  speaking = false; rsPos = 0;
  post({ type: 'speech', on: false });
  post({ type: 'stopped' });
}
