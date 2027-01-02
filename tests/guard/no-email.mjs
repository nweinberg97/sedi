// Guardrail: no email address may be committed to this repo. The support address is loaded at run time
// from support-contact.json, which is git-ignored and written at deploy time from a secret.
// Run: node tests/guard/no-email.mjs   (exits 1 and names the file and line if it finds one)
import { execSync } from 'node:child_process';
import { readFileSync } from 'node:fs';

const ALLOWED = [/@users\.noreply\.github\.com$/i, /^noreply@anthropic\.com$/i, /@example\.(com|org)$/i];
const EMAIL = /[A-Z0-9._%+-]+@[A-Z0-9-]+(?:\.[A-Z0-9-]+)*\.[A-Z]{2,}/gi;
const SKIP = /(^|\/)(node_modules|fonts|img)\/|\.(png|jpe?g|gif|webp|ico|woff2?|ttf|pdf|onnx|bin|wasm)$/i;

const files = execSync('git ls-files', { encoding: 'utf8' }).split('\n').filter(f => f && !SKIP.test(f));
const bad = [];
if (files.includes('support-contact.json')) bad.push('support-contact.json is committed: remove it with git rm --cached');
for (const f of files) {
  let text;
  try { text = readFileSync(f, 'utf8'); } catch { continue; }
  text.split('\n').forEach((line, i) => {
    for (const m of line.matchAll(EMAIL)) {
      const addr = m[0];
      if (/\.(png|jpe?g|svg|webp|js|css|json|mjs)$/i.test(addr)) continue; // file names like icon@2x.png
      if (ALLOWED.some(a => a.test(addr))) continue;
      bad.push(`${f}:${i + 1}: ${addr.replace(/(.).*@/, '$1…@')}`);
    }
  });
}
if (bad.length) { console.error('Email addresses found in the repo:\n' + bad.join('\n')); process.exit(1); }
console.log(`No email addresses in ${files.length} tracked files.`);
