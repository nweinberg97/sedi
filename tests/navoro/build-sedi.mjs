// Builds Navoro for Sedi from this engine (Clicky Lite's improved fork of Navoro, in Navoro's own look):
// the SDK bundle -> sedi/navoro/navoro.js, and the knowledge pack from Sedi's help center -> sedi/navoro/navoro-pack.json.
import { build } from 'esbuild';
import { execFileSync } from 'node:child_process';
import { statSync } from 'node:fs';
const SEDI = '/home/claude/sedi';
const out = `${SEDI}/navoro/navoro.js`;
await build({
  entryPoints: ['engine/sdk/src/index.ts'], outfile: out, bundle: true, format: 'iife', globalName: 'NavoroSDK', minify: true,
  target: ['es2022', 'chrome110', 'firefox115', 'safari16'], legalComments: 'none', logLevel: 'warning',
  banner: { js: '/* Navoro in-app help, by Nitai Weinberg. Runs on this device; nothing is sent anywhere. */' },
  define: { 'process.env.NODE_ENV': '"production"', __NAVORO_SDK_VERSION__: '"0.2.0"' },
});
console.log(`[build] navoro.js ${(statSync(out).size / 1024).toFixed(1)} KB`);
execFileSync(process.execPath, ['--disable-warning=ExperimentalWarning', 'engine/scripts/clicky-pack.ts', `${SEDI}/navoro.config.json`], { stdio: 'inherit' });
