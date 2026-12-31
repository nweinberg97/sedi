import { suggest } from '../../js/unload-parse.js';
import { CASES } from './heldout.mjs';
const now = new Date('2026-12-29T10:00:00');
let ok = 0, total = 0, extra = 0, leaks = 0; const fails = [];
for (const c of CASES) {
  const got = suggest(c.say, { now, tabs: [{ name: 'Health' }, { name: 'Work' }, { name: 'Relationships' }] });
  const used = new Set();
  for (const [type, words] of c.want) {
    total++;
    const i = got.findIndex((g, j) => !used.has(j) && words.every(w => g.title.toLowerCase().includes(w)));
    if (i >= 0 && got[i].type === type) { ok++; used.add(i); }
    else fails.push(`MISS ${type} [${words}] in "${c.say}"\n     got: ${got.map(g => g.type + ':' + g.title).join(' | ') || '(nothing)'}`);
    if (i >= 0) used.add(i);
  }
  got.forEach((g, j) => { if (!used.has(j)) { extra++; fails.push(`EXTRA ${g.type}:${g.title}  from "${c.say}"`); } });
  for (const n of c.none || []) if (got.some(g => g.title.toLowerCase().includes(n))) { leaks++; }
}
console.log(fails.join('\n'));
console.log(`\nexpected cards found with right type: ${ok}/${total}   extra cards: ${extra}   small talk that became a card: ${leaks}`);
