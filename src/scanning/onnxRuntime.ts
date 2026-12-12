import * as ort from 'onnxruntime-web/wasm'
import wasmUrl from 'onnxruntime-web/ort-wasm-simd-threaded.wasm?url'
import moduleUrl from 'onnxruntime-web/ort-wasm-simd-threaded.mjs?url'

// Use same-origin build assets so Safari can load them through the phone preview.
ort.env.wasm.wasmPaths = { wasm: wasmUrl, mjs: moduleUrl }
ort.env.wasm.numThreads = 1

export { ort }
