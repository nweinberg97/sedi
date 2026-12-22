"""Run Clicky Lite's question banks against Navoro in the real Sedi. Usage: nvq.py [url]"""
import json, re, sys, glob
from playwright.sync_api import sync_playwright
url = sys.argv[1] if len(sys.argv) > 1 else 'http://localhost:8800/#/home'
banks = sorted(glob.glob(sys.argv[2] if len(sys.argv) > 2 else 'tests/navoro/sedi_questions*.json'))
norm = lambda s: re.sub(r'[^a-z0-9 ]', '', s.lower().replace('’', "'")).strip()
READ = "(()=>{const r=document.querySelector('navoro-root');const a=r.shadowRoot.querySelectorAll('.answer');return a.length?a[a.length-1].innerText:''})()"
tot = okt = 0; misses = []
with sync_playwright() as p:
    b = p.chromium.launch(); pg = b.new_page(viewport={'width': 1280, 'height': 820})
    pg.goto(url); pg.wait_for_timeout(2500)
    for bank in banks:
        Q = json.load(open(bank)); ok = 0
        for q, want in Q:
            pg.evaluate("q=>Navoro.ask(q)", q); pg.wait_for_timeout(300)
            ans = pg.evaluate(READ)
            m = re.search(r"here.s how to (.+?): \d+ steps?", ans, re.I) or re.search(r"here.s (your data): \d+ steps?", ans, re.I)
            got = m.group(1) if m else ans[:70]
            if m and (norm(got) == norm(want) or norm(want).startswith(norm(got))): ok += 1
            else: misses.append((bank.split('/')[-1], q, want, got))
        print(f"{bank.split('/')[-1]}: {ok}/{len(Q)}"); tot += len(Q); okt += ok
    b.close()
json.dump(misses, open('/tmp/navoro_misses.json', 'w'), indent=1)
print(f"TOTAL {okt}/{tot}")
