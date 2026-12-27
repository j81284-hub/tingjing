# 本機語音辨識用的第三方檔案

這個資料夾的檔案不是本專案寫的，原樣取自 [k2-fsa/sherpa-onnx](https://github.com/k2-fsa/sherpa-onnx) 的公開發行版，授權依各原專案。

| 檔案 | 來源 |
| --- | --- |
| `sherpa-onnx-wasm-main-vad-asr.wasm`、`sherpa-onnx-*.js` | sherpa-onnx v2.0.4 預先編譯的 WebAssembly（`sherpa-onnx-wasm-2.0.4-vad-asr-sense-voice-int8-silero-vad.tar.bz2`），只取執行檔，不含其中的模型 |
| `model.data.*` 內的 `zipformer-ctc.onnx`、`tokens.txt` | `asr-models` 發行版的 `sherpa-onnx-zipformer-ctc-small-zh-int8-2025-07-16`（中文 Zipformer CTC 小模型） |
| `model.data.*` 內的 `silero_vad.onnx` | [Silero VAD](https://github.com/snakers4/silero-vad) |

唯一的改動：`sherpa-onnx-wasm-main-vad-asr.js` 裡寫死的模型清單改成讀 `Module.tjPackage`，
讓模型可以切成數份（每份小於 GitHub 的單檔上限）由 `asr-worker.js` 下載後組合。
`model.json` 記錄各檔在組合後資料中的位置與 SHA-256。
