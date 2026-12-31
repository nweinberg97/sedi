# Navoro in Sedi: build and tests

`navoro/navoro.js` is built from the Navoro engine as improved in the Clicky-Lite repo (`engine/`), renamed back
to Navoro and in Navoro's own look (no Clicky styling or wording). `navoro/navoro-pack.json` is built from
`docs/help-center.md` with `navoro.config.json`.

Build: copy Clicky-Lite's `engine/` next to `build-sedi.mjs`, apply the Navoro renames, `npm i esbuild@0.28.2`,
then `node build-sedi.mjs` (it writes both files into this repo).

Tests (serve the repo root first: `python3 -m http.server 8800`):

```sh
python3 tests/navoro/questions.py                                   # Clicky Lite's 255 phrasings
python3 tests/navoro/questions.py http://localhost:8800/#/home tests/navoro/heldout.json   # 60 unseen phrasings
python3 tests/navoro/sedi_other.py                                  # troubleshooting, definitions, overviews, finder
SHARD=0/3 python3 tests/navoro/sedi_sweep2.py 1280                  # every walkthrough clicked through (run 0/3, 1/3, 2/3)
SHARD=0/3 python3 tests/navoro/sedi_sweep2.py 600                   # same at side-panel width
```

## Browse help (Dec 22)
`engine-changes/` holds the Navoro engine files changed to add "Or browse by tool": the pack builder groups every
how-to by the patterns in `navoro.config.json` → `launcher.browse` (first match wins, leftovers go to "More"),
and the panel shows one tile per tool. Copy them over the engine in navoro-sedi before rebuilding with build-sedi.mjs.
`sedi_questions_browse.json` asks every browse question and expects its own answer (81/81).

## Sedi Help look (Dec 31)
After rebuilding `navoro/navoro.js`, re-apply the Sedi Help patch: the header reads "Sedi Help · Answers and
walkthroughs, on this device" (not "Guided by Navoro"), the colour tokens use Sedi's (white paper, soft lines, sky
accent #7FB8E6 instead of lime), corners are 22px, and the mark is a "?" on Sedi's ink instead of the N.
