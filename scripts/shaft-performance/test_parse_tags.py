"""
The session-tag template (README, "Tagging sessions") and the plain tags it
sits beside. Invented golfer handles only.

    python3 scripts/shaft-performance/test_parse_tags.py
"""
import importlib.util
from pathlib import Path

spec = importlib.util.spec_from_file_location('build', Path(__file__).with_name('build.py'))
build = importlib.util.module_from_spec(spec)
spec.loader.exec_module(build)
parse, label = build.parse_tags, build.label

passed = failed = 0


def check(cond, msg):
    global passed, failed
    if cond:
        passed += 1
    else:
        failed += 1
        print(f'  x {msg}')


print('[a fully tagged template session]')
p = parse(['g:testera', 'h:taylormade qi10 ls', 'l:9', 'a:10.5', 's:hzrdus smoke black', 'w:60', 'f:6.5'], 'driver')
check(p['template'] and p['templateMissing'] == [] and p['unknownTags'] == [], 'complete, nothing unknown')
check(p['names'] == ['testera'], 'golfer from g:')
check(p['head']['brand'] == 'TaylorMade' and p['head']['model'] == 'Qi10 LS', 'head by brand + model')
check(p['head']['stampedLoftDeg'] == 9.0 and p['head']['loftDeg'] == 10.5, 'stamped loft from l:, setting from a:')
check(p['shaft']['model'] == 'HZRDUS Smoke Black' and p['shaft']['weightClassG'] == 60, 'shaft and weight')
check(p['shaft']['flex'] == {'label': '6.5', 'letter': 'X'}, 'Project X 6.5 reads as X')
check(p['shaft']['catalogId'] == 'hzrdus-smoke-black-60', 'linked to the catalog entry')
check(label(p['head'], p['shaft'], 'driver') == 'TaylorMade Qi10 LS 9° set to 10.5° | Project X HZRDUS Smoke Black 60g 6.5 (X)', 'readable setup label')

print('\n[normalization keys and catalog lines work as h: and s:]')
p = parse(['g:testerb', 'h:qi10ls', 'l:10.5', 's:hzrdus gen 5', 'w:70', 'f:x'], 'driver')
check(p['head']['model'] == 'Qi10 LS' and p['shaft']['model'] == 'HZRDUS Black Gen 5', 'normalization keys')
check(p['head']['loftDeg'] == 10.5, 'no a: means the head plays at its stamped loft')
cat = next(c for c in build.CAT_SHAFTS if c.get('line'))
p = parse(['g:testerc', 'h:qi10ls', 'l:9', f"s:{cat['brand']} {cat['line']}"], 'driver')
check(p['shaft'] and p['shaft']['model'] == cat['line'] and p['unknownTags'] == [], 'a catalog shaft line is recognized')

print('\n[stock, settings, and what gets set aside]')
p = parse(['g:testerd', 'h:kingf6', 'l:10.5', 's:stock'], 'driver')
check(p['shaft']['stock'] and p['shaft']['model'] == 'Red Tie 6Q4', "s:stock uses the head's known stock shaft")
p = parse(['g:testere', 'h:qi10ls', 'l:9', 's:stock', 'x:rear-weight'], 'driver')
check(p['shaft']['stock'] and p['head']['setting'] == 'weight: rear', 'stock with unknown model; setting from x:')
p = parse(['g:testerf', 'h:qi10ls', 's:hzrdus gen 5'], 'driver')
check(p['templateMissing'] == ['l:'], 'a missing l: is reported')
p = parse(['g:testerg', 'h:mystery driver 3000', 'l:9', 's:hzrdus gen 5'], 'driver')
check(p['unknownTags'] == ['h:mystery driver 3000'] and p['head'] is None, 'an unknown head is reported, not guessed')
p = parse(['g:testerh', 'h:qi10ls', 'l:9', 's:hzrdus gen 5', 'practice'], 'driver')
check(p['names'] == ['testerh'] and p['unknownTags'] == ['practice'], 'with the template, a stray word is not a second golfer')

print('\n[plain tags work as before]')
p = parse(['testeri', 'qi10ls', '9', 'hzrdus gen 5', '60g', '6.5'], 'driver')
check(not p['template'] and p['templateMissing'] == [], 'no template')
check(p['names'] == ['testeri'] and p['head']['loftDeg'] == 9.0 and p['shaft']['flex']['letter'] == 'X', 'golfer, loft and flex read the old way')
check(p['head']['stampedLoftDeg'] is None, 'plain tags never set a stamped loft the head entry lacks')

print('\n[golfer IDs are numbered within each report, with nothing kept]')
def report(*handles):
    return {'StrokeGroups': [{'Tags': [{'Name': f'g:{h}'}, {'Name': 'h:qi10ls'}, {'Name': 'l:9'}, {'Name': 's:stock'}]}
                             for h in handles]}
ids1 = build.report_golfer_ids('R1', report('testerj', 'testerk', 'testerj'))
check(sorted(ids1.values()) == ['R1-G1', 'R1-G2'], 'one ID per golfer in the report, prefixed with the report')
ids2 = build.report_golfer_ids('R2', report('testerk', 'testerj'))
check(sorted(ids2.values()) == ['R2-G1', 'R2-G2'], 'the next report numbers its golfers from 1 again')
check(set(ids1.values()).isdisjoint(ids2.values()), 'no ID is shared between reports')
check(build.report_golfer_ids('R1', report('testerk', 'testerj')) == ids1, 'the same report always gets the same numbers')
check(not hasattr(build, 'KEY') and not hasattr(build, 'KEY_PATH'), 'no golfer key is read or written')

print(f'\n{passed} passed, {failed} failed')
if failed:
    raise SystemExit(1)
