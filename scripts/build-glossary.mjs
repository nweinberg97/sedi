// Writes js/glossary.js into Help: one Navoro walkthrough per term, a Glossary group in Help's browse list, and the
// Glossary section at the end of docs/help-center.md. Run: node scripts/build-glossary.mjs
import { readFileSync, writeFileSync } from 'node:fs';
import { GLOSSARY, walkthroughQ } from '../js/glossary.js';

const root = new URL('../', import.meta.url);
const packUrl = new URL('navoro/navoro-pack.json', root);
const pack = JSON.parse(readFileSync(packUrl, 'utf8'));

// Out with the old glossary and practices (kb.*), and any earlier build of this one.
pack.items = pack.items.filter(i => !i.id.startsWith('kb.'));
pack.chunks = pack.chunks.filter(c => !c.id.startsWith('kb.') && !c.id.startsWith('gl.'));
pack.workflows = pack.workflows.filter(w => !w.id.startsWith('glossary-'));
pack.launcher.browse = pack.launcher.browse.filter(b => !/^Glossary/.test(b.label));

for (const [key, label] of [['quick-view', 'Quick view'], ['unload', 'Unload']]) {
  if (!pack.mappings.some(m => m.key === key)) pack.mappings.push({ key, label, strategies: [{ type: 'aria_label', value: label }, { type: 'text', value: label }], confidence: 0.55, validation: 'unverified' });
}

for (const g of GLOSSARY) {
  const lower = g.term.toLowerCase();
  const asks = [g.term, ...g.also];
  pack.workflows.push({
    id: `glossary-${g.id}`, title: walkthroughQ(g),
    summary: `${g.steps.length} steps, from “${g.steps[0][0]}” to “${g.steps.at(-1)[0]}”.`,
    kind: 'task', prerequisites: [], confidence: 0.95, sourceTitle: 'Sedi Help Center',
    excerpt: `**${g.term}:** ${g.what} ${g.why} Here’s how to do it in Sedi.`,
    steps: [{ title: `What ${lower === 'priorities' || lower === 'smart goal' ? (lower === 'priorities' ? 'priorities are' : 'a SMART goal is') : `${lower} is`}`, instruction: `${g.what} ${g.why}`, targetKey: null },
      ...g.steps.map(([title, instruction, targetKey]) => ({ title, instruction, targetKey }))],
    // Only questions about the idea itself ("what is…", "teach me…"); plain how-to questions keep their own walkthroughs.
    aliases: [...new Set([`what is ${lower}`, `what is a ${lower}`, `whats ${lower}`, `teach me ${lower}`, `explain ${lower}`, `try ${lower}`, `define ${lower}`, ...asks.slice(1).flatMap(a => [`what is ${a.toLowerCase()}`, `what is a ${a.toLowerCase()}`])])].slice(0, 30),
  });
  pack.chunks.push({ id: `gl.${g.id}`, heading: g.term, text: `${g.what} ${g.why} In Sedi: ${g.steps.map(s => s[1]).join(' ')}`, sourceTitle: 'Sedi Help Center' });
}
// Plain how-to phrasings belong to the everyday walkthroughs, not the glossary: say so, so they keep winning.
const HOWTO = {
  'unload-everything-on-your-mind': ['brain dump', 'empty my brain', 'brain dump everything', 'do a brain dump'],
  'add-a-routine': ['build a habit', 'i want to build a habit', 'track a daily habit', 'start a habit'],
  'plan-your-week': ['weekly planning', 'plan my week'],
  'add-to-today-s-plan': ['plan my day', 'how do i plan my day', 'make a plan for today'],
};
for (const w of pack.workflows) if (HOWTO[w.id]) w.aliases = [...new Set([...(w.aliases || []), ...HOWTO[w.id]])].slice(0, 30);
const book = '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.6" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M5 4.5h9.5A2.5 2.5 0 0 1 17 7v12.5H7.5A2.5 2.5 0 0 1 5 17V4.5z"/><path d="M5 17a2.5 2.5 0 0 1 2.5-2.5H17"/></svg>';
pack.launcher.browse.push({ label: 'Glossary', icon: book, items: GLOSSARY.map(g => ({ title: g.term, q: walkthroughQ(g) })) });
writeFileSync(packUrl, JSON.stringify(pack));

const docUrl = new URL('docs/help-center.md', root);
let doc = readFileSync(docUrl, 'utf8');
const at = doc.indexOf('\n## Glossary');
if (at >= 0) doc = doc.slice(0, at).trimEnd() + '\n';
doc += `\n## Glossary\n\nIdeas you can practise in Sedi. Ask Atom or Help “What is time blocking?” and it shows you how.\n\n${GLOSSARY.map(g =>
  `### ${g.term}\n\n${g.what} ${g.why}\n\n${g.steps.map((s, i) => `${i + 1}. ${s[1]}`).join('\n')}\n`).join('\n')}`;
writeFileSync(docUrl, doc);
console.log(`${GLOSSARY.length} terms; ${pack.workflows.length} walkthroughs; ${pack.items.length} items`);
