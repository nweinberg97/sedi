// Guardrail: Sedi's AI brain only uses open models from Google or Apple (Tai's rule, Jan 2 2027).
// Voice (Whisper, Moonshine, Silero) is allowed for now, by his choice, until Google or Apple offer one for the browser.
// Run: node tests/guard/models.mjs   (exits 1 and names the file and line if another text model appears)
import { execSync } from 'node:child_process';
import { readFileSync } from 'node:fs';
const VOICE_OK = /onnx-community\/(whisper-(base|small)|moonshine-base-ONNX|silero-vad)$/;
const MAKER_OK = /^(google|apple|onnx-community\/gemma-|onnx-community\/.*openelm)/i;
const files = execSync('git ls-files "*.js" "*.mjs" "*.json" "*.html"', { encoding: 'utf8' }).split('\n').filter(f => f && !f.startsWith('tests/'));
const bad = [];
for (const f of files) {
  readFileSync(f, 'utf8').split('\n').forEach((line, i) => {
    if (/RETIRED_MODELS = /.test(line)) return; // the list of models Sedi deletes
    for (const m of line.matchAll(/['"`]((?:onnx-community|Xenova|HuggingFaceTB|Qwen|meta-llama|microsoft|mistralai|deepseek-ai|google|apple)\/[\w.-]+)['"`]/g)) {
      const id = m[1];
      if (VOICE_OK.test(id) || MAKER_OK.test(id)) continue;
      bad.push(`${f}:${i + 1}: ${id}`);
    }
    if (/\b(qwen|smollm|llama|deepseek|mistral|phi-?\d)/i.test(line) && !/RETIRED|retire/i.test(line)) bad.push(`${f}:${i + 1}: mentions a non-Google model`);
  });
}
if (bad.length) { console.error('Models that are not Google or Apple:\n' + bad.join('\n')); process.exit(1); }
console.log('AI models: only Google (Gemma 3) for the brain, plus the voice models you chose to keep.');
