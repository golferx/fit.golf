#!/usr/bin/env python3
"""
Build the private shaft-performance dataset from TrackMan multi-session report
JSON files (the report API's raw response).

    python3 scripts/shaft-performance/build.py RAW_REPORT.json [RAW_REPORT2.json ...]

Writes, into data/shaft-performance/:
  strokes.csv     every shot: anonymized golfer, normalized equipment, metrics
                  in mph / yards / feet / degrees / rpm, and kept-or-removed
                  with the reason
  setups.json     per golfer x setup (head + loft + shaft): averages and spread
                  of the kept shots
  golfers.json    per golfer: swing profile from kept driver shots
  shafts.json     per shaft: every golfer x setup that used it
  sources.json    one entry per report: date, conditions, counts

Anonymization: golfer name tags become numbers within each report (R1-G1,
R1-G2 ...), in an order unrelated to the names. No list of names is kept, so
an ID can't be traced back to a person, and the same golfer in two reports gets
two unrelated IDs. The account holder's name, birthday, gender and handicap, the GPS location,
TrackMan's IDs and shot times are never written; only the date is kept. The
report is identified only by a hash, for de-duplication.

This dataset is NOT read by the site and does not affect recommendations.
"""
import csv, hashlib, json, re, statistics as st, sys
from pathlib import Path

ROOT = Path(__file__).resolve().parents[2]
HERE = ROOT / 'data' / 'shaft-performance'
NORM = json.loads((HERE / 'normalization.json').read_text())
CATALOG = ROOT / 'src' / 'lib' / 'shafts.json'
CAT_IDS = set()
CAT_SHAFTS = []
if CATALOG.exists():
    _c = json.loads(CATALOG.read_text())
    CAT_SHAFTS = _c['shafts'] if isinstance(_c, dict) and 'shafts' in _c else _c
    CAT_IDS = {s['id'] for s in CAT_SHAFTS}

MPH, YD, FT = 2.2369362920544, 1.0936132983, 3.280839895
WOODS = {'driver', '3-wood', '5-wood', '7-wood'}

# Outlier rules (see README): thresholds kept here so they're easy to review.
SPEED_BAND = 0.08          # club speed more than 8% from the golfer's median for that club
SMASH_DROP = 0.07          # smash this far below the golfer's median for that club = mishit
TOPPED_LAUNCH = 3.0        # degrees; woods and driver only
ROBUST_Z = 3.5             # within a golfer x setup, on ball speed / launch / spin (n >= 4)
MAD_FLOOR = {'ballMph': 2.5, 'launchDeg': 1.5, 'spinRpm': 400.0}   # typical within-session spread
CARRY_ANOMALY = 0.80       # carry under 80% of the setup median while ball speed (3%) and launch (2.5°) are normal


def r(v, nd=1):
    return None if v is None else round(v, nd)


def med(xs):
    xs = [x for x in xs if x is not None]
    return st.median(xs) if xs else None


def mean_sd(xs, nd=1):
    xs = [x for x in xs if x is not None]
    if not xs:
        return None
    return {'mean': round(st.mean(xs), nd), 'sd': round(st.stdev(xs), nd) if len(xs) > 1 else None, 'n': len(xs)}


# The tagging template (README, "Tagging sessions"): one letter and a colon
# per tag, so nothing is misread. g golfer, h head, l stamped loft, a loft the
# hosel is set to, s shaft (or s:stock), w weight class in grams, f flex as
# printed, x head setting. g, h, l and s are required.
PREFIXED = re.compile(r'^([ghlaswfx])\s*:\s*(.+)$')
TEMPLATE_REQUIRED = ('g', 'h', 'l', 's')


def _words(s):
    return re.sub(r'\s+', ' ', (s or '').lower()).strip()


def _find_head(text):
    """An h: value: a normalization.json key, or its brand + model, or model."""
    if text in NORM['heads']:
        return text, NORM['heads'][text]
    for k, v in NORM['heads'].items():
        if text in (_words(f"{v.get('brand', '')} {v.get('model', '')}"), _words(v.get('model'))):
            return k, v
    return None, None


def _find_shaft(text):
    """An s: value: a normalization.json key or its (brand) model, else a
    catalog shaft line with or without its brand."""
    if text in NORM['shafts']:
        return text, NORM['shafts'][text]
    for k, v in NORM['shafts'].items():
        if text in (_words(f"{v.get('brand', '')} {v.get('model', '')}"), _words(v.get('model'))):
            return k, v
    for c in CAT_SHAFTS:
        line = c.get('line') or c['model']
        if text in (_words(f"{c['brand']} {line}"), _words(line)):
            return None, {'brand': c['brand'], 'model': line, 'catalogLine': line}
    return None, None


def _catalog_id(shaft, weight):
    """The catalog entry for a shaft line at a weight class (w:60 matches a
    model ending in 60, or in 6 for Fujikura-style weight codes)."""
    line = shaft.get('catalogLine')
    if not line or not weight:
        return None
    hits = [c['id'] for c in CAT_SHAFTS if c['brand'] == shaft['brand'] and (c.get('line') or c['model']) == line
            and re.search(r'(\d+)$', c['model']) and int(re.search(r'(\d+)$', c['model']).group(1)) in (weight, weight // 10)]
    return hits[0] if len(hits) == 1 else None


def _float(v):
    try:
        return float(v)
    except (TypeError, ValueError):
        return None


def parse_tags(tags, club_type, overrides=None):
    """Split a session's tags into golfer names and normalized equipment.

    Template tags (g:, h:, l:, s: ...) are read first. Plain tags still work
    through the normalization.json vocabulary, as before."""
    overrides = overrides or {}
    tags = [t.strip().lower() for t in tags if t and t.strip()]
    pre, plain = {}, []
    for t in tags:
        m = PREFIXED.match(t)
        if m:
            pre.setdefault(m.group(1), _words(m.group(2)))
        else:
            plain.append(t)
    template = bool(pre)
    tags = plain
    head = shaft = None
    loft = loft_tag = weight = flex_raw = setting = None
    stamped = None
    names, unknown = [], []
    stock_tag = False
    if template:
        if 'g' in pre:
            names.append(pre['g'])
        if 'h' in pre:
            k, v = _find_head(pre['h'])
            if v:
                head = dict(v) | overrides.get(k, {}); head['tag'] = k
            else:
                unknown.append(f"h:{pre['h']}")
        if 's' in pre:
            if pre['s'] == 'stock':
                stock_tag = True
            else:
                k, v = _find_shaft(pre['s'])
                if v:
                    shaft = dict(v) | (overrides.get(k, {}) if k else {}); shaft['tag'] = k or pre['s']
                else:
                    unknown.append(f"s:{pre['s']}")
        stamped = _float(pre.get('l'))
        if 'l' in pre and stamped is None:
            unknown.append(f"l:{pre['l']}")
        loft = _float(pre.get('a'))
        if 'a' in pre and loft is None:
            unknown.append(f"a:{pre['a']}")
        if loft is None:
            loft = stamped
        if 'w' in pre:
            w = re.fullmatch(r'(\d{2,3})\s*g?', pre['w'])
            if w:
                weight = int(w.group(1))
            else:
                unknown.append(f"w:{pre['w']}")
        if 'f' in pre:
            flex_raw = pre['f']
        if 'x' in pre:
            setting = NORM['headSettings'].get(pre['x'], pre['x'])
    has_px = (shaft or {}).get('flexSystem') == 'projectx' or any(
        t in NORM['shafts'] and NORM['shafts'][t].get('flexSystem') == 'projectx' for t in tags)
    for t in tags:
        if t in NORM['heads']:
            head = dict(NORM['heads'][t]) | overrides.get(t, {}); head['tag'] = t
        elif t in NORM['shafts']:
            shaft = dict(NORM['shafts'][t]) | overrides.get(t, {}); shaft['tag'] = t
        elif t in NORM['brandWords']:
            continue
        elif t in NORM['headSettings']:
            setting = NORM['headSettings'][t]
        elif re.fullmatch(r'\d{2,3}g', t):
            weight = int(t[:-1])
        elif has_px and t in NORM['flex']['projectx']:
            flex_raw = t
        elif t in NORM['flex']['letters']:
            flex_raw = t
        elif re.fullmatch(r'\d{1,2}(\.\d)?', t) and 7 <= float(t) <= 30:
            loft = float(t)
        elif re.fullmatch(r'\d{1,2}(\.\d)?-\d{1,2}(\.\d)?', t):
            loft_tag = t
        elif re.fullmatch(r'[a-z]+', t) and not template:
            names.append(t)          # not equipment vocabulary: a golfer name
        else:
            unknown.append(t)        # with the template, golfers come only from g:
    flex = None
    if flex_raw:
        flex = {'label': flex_raw, 'letter': NORM['flex']['projectx'].get(flex_raw) if has_px and flex_raw in NORM['flex']['projectx'] else NORM['flex']['letters'].get(flex_raw)}
    if head and head.get('clubType') is None:
        head['clubType'] = club_type
    if head and stamped is not None:
        head['stampedLoftDeg'] = stamped
    if shaft and weight is None and shaft.get('defaultWeightG'):
        weight = shaft['defaultWeightG']
    stock = False
    if head and head.get('stockShaft') and not shaft:
        shaft = dict(head['stockShaft']); stock = True
    elif stock_tag:
        shaft = {'brand': None, 'model': 'stock shaft, model unknown'}; stock = True
    catalog_id = None
    if shaft and shaft.get('catalogPrefix') and weight:
        cid = f"{shaft['catalogPrefix']}{weight}"
        catalog_id = cid if cid in CAT_IDS else None
    elif shaft and shaft.get('catalogLine'):
        catalog_id = _catalog_id(shaft, weight)
    missing = [f'{p}:' for p in TEMPLATE_REQUIRED if p not in pre] if template else []
    return {
        'names': names,
        'template': template,
        'templateMissing': missing,
        'head': None if not head else {k: head.get(k) for k in ('brand', 'model', 'confirm', 'note', 'stampedLoftDeg')} | {
            'loftDeg': loft, 'loftTag': loft_tag, 'setting': setting},
        'exclude': head.get('exclude') if head else None,
        'shaft': None if not (shaft or weight or flex) else {
            'brand': shaft and shaft.get('brand'), 'model': shaft and shaft.get('model'),
            'weightClassG': weight, 'flex': flex, 'catalogId': catalog_id,
            'confirm': shaft and shaft.get('confirm'), 'note': shaft and shaft.get('note'),
            'modelTagged': bool(shaft), 'stock': stock,
        },
        'unknownTags': unknown,
    }


def label(head, shaft, club):
    h = 'untagged head' if not head else ' '.join(x for x in [head['brand'] or '', head['model'] or ''] if x)
    if head and head.get('stampedLoftDeg') is not None:
        h += f" {head['stampedLoftDeg']:g}°" + (f" set to {head['loftDeg']:g}°" if head.get('loftDeg') is not None and head['loftDeg'] != head['stampedLoftDeg'] else '')
    elif head and head.get('loftDeg') is not None:
        h += f" {head['loftDeg']:g}°"
    elif head and head.get('loftTag'):
        h += f" ({head['loftTag']})"
    if head and head.get('setting'):
        h += f", {head['setting']}"
    if club != 'driver':
        h = f"{club}: {h}"
    if not shaft:
        return f"{h} | untagged shaft"
    s = ' '.join(x for x in [shaft['brand'] or '', shaft['model'] or 'model not tagged'] if x)
    if shaft.get('weightClassG'):
        s += f" {shaft['weightClassG']}g"
    fx = shaft.get('flex')
    if fx:
        numeric = re.fullmatch(r'\d\.\d', fx['label'] or '')
        s += f" {fx['label']} ({fx['letter']})" if numeric and fx['letter'] else f" {fx['letter'] or fx['label'].upper()}"
    if shaft.get('stock'):
        s += ' (stock)'
    return f"{h} | {s}"


def slug(s):
    return re.sub(r'[^a-z0-9]+', '-', s.lower()).strip('-')


def stroke_row(m, nm, details):
    g = lambda k, mul=1.0, nd=1: r(m[k] * mul, nd) if isinstance(m.get(k), (int, float)) else None
    total_n = nm.get('Total') if isinstance(nm.get('Total'), (int, float)) else None
    return {
        'clubMph': g('ClubSpeed', MPH), 'ballMph': g('BallSpeed', MPH), 'smash': g('SmashFactor', 1, 3),
        'launchDeg': g('LaunchAngle'), 'launchDirDeg': g('LaunchDirection'),
        'spinRpm': g('SpinRate', 1, 0), 'spinAxisDeg': g('SpinAxis'),
        'attackDeg': g('AttackAngle'), 'dynamicLoftDeg': g('DynamicLoft'), 'spinLoftDeg': g('SpinLoft'),
        'clubPathDeg': g('ClubPath'), 'faceAngleDeg': g('FaceAngle'), 'faceToPathDeg': g('FaceToPath'),
        'swingPlaneDeg': g('SwingPlane'), 'swingDirDeg': g('SwingDirection'),
        'lowPointIn': g('LowPointDistance', 39.37007874, 1),
        'lowPointHeightIn': g('LowPointHeight', 39.37007874, 2), 'lowPointSideIn': g('LowPointSide', 39.37007874, 1),
        'dPlaneTiltDeg': g('DPlaneTilt'), 'dynamicLieDeg': g('DynamicLie'), 'swingRadiusFt': g('SwingRadius', FT, 2),
        'impactOffsetMm': g('ImpactOffset', 1000, 0), 'impactHeightMm': g('ImpactHeight', 1000, 0),
        'carryYd': g('Carry', YD), 'totalYd': g('Total', YD), 'totalNormYd': r(total_n * YD) if total_n is not None else None,
        'carrySideYd': g('CarrySide', YD), 'totalSideYd': g('TotalSide', YD),
        'apexFt': g('MaxHeight', FT, 0), 'descentDeg': g('LandingAngle'), 'hangTimeS': g('HangTime', 1, 2),
        'curveYd': g('Curve', YD), 'lastDataS': g('LastData', 1, 2),
        'smashIndex': g('SmashIndex', 1, 3), 'spinIndex': g('SpinIndex', 1, 3),
        'ballSpeedDiffMph': g('BallSpeedDifference', MPH), 'spinRateDiffRpm': g('SpinRateDifference', 1, 0),
        'flagOutsideTeeArea': 'OutsideTeeAreaForClubData' in details, 'flagVideoIssues': 'VideoIssues' in details,
        'dexterity': m.get('PlayerDexterity'),
    }


def robust_z(x, xs, floor):
    m = st.median(xs)
    mad = st.median([abs(v - m) for v in xs]) * 1.4826
    return abs(x - m) / max(mad, floor)


def report_golfer_ids(src, report):
    """Number a report's golfer tags R1-G1, R1-G2 ... in an order unrelated to
    the names. Nothing is saved, so no ID can be traced back to a name, and a
    golfer who appears in two reports gets two unrelated IDs."""
    names = set()
    for grp in report.get('StrokeGroups', []):
        tg = [t.get('Name') if isinstance(t, dict) else t for t in (grp.get('Tags') or [])]
        names.update(parse_tags(tg, 'driver')['names'])
    ordered = sorted(names, key=lambda x: hashlib.sha256(x.encode()).hexdigest())
    return {nm: f"{src}-G{i}" for i, nm in enumerate(ordered, start=1)}


def build(raw_paths):
    rows, sources = [], []
    for ri, p in enumerate(raw_paths, start=1):
        d = json.loads(Path(p).read_text())
        rid = d.get('Id') or Path(p).stem
        rhash = hashlib.sha256(str(rid).encode()).hexdigest()[:16]
        overrides = NORM.get('overrides', {}).get(rhash, {})
        src = f"R{ri}"
        report_rows = []
        golfer_ids = report_golfer_ids(src, d)
        for gi, grp in enumerate(d.get('StrokeGroups', []), start=1):
            club = NORM['clubTypes'].get(grp.get('Club'), (grp.get('Club') or 'unknown').lower())
            tags = [t.get('Name') if isinstance(t, dict) else t for t in (grp.get('Tags') or [])]
            parsed = parse_tags(tags, club, overrides)
            names = parsed['names']
            gid = golfer_ids.get(names[0]) if len(names) == 1 else None
            setup = label(parsed['head'], parsed['shaft'], club)
            split = overrides.get('_sessions', {}).get(f"S{gi}")
            for si, s in enumerate(grp.get('Strokes', []), start=1):
                m = s.get('Measurement') or {}
                row = {'source': src, 'session': f"{src}-S{gi}", 'shot': f"{src}-S{gi}-{si}", 'golfer': gid, 'clubType': club,
                       'splitAmong': [f"{src}-{g}" for g in split['golfers']] if split else None,
                       'setupId': slug(setup), 'setup': setup,
                       'head': parsed['head'], 'shaft': parsed['shaft']}
                row.update(stroke_row(m, s.get('NormalizedMeasurement') or {}, set((s.get('MeasurementDetails') or {}).keys())))
                bt = m.get('BallTrajectory') or []
                TRAJ.append({'shot': row['shot'],
                             'teePositionM': [r(v, 3) for v in (m.get('TeePosition') or [])] or None,
                             'ballTrajectoryM': [[r(pt.get('X'), 2), r(pt.get('Y'), 2), r(pt.get('Z'), 2)] for pt in bt] or None})
                row['kept'], row['reason'], row['reasonDetail'], row['carryExcluded'] = True, '', '', False
                if gid is None:
                    row['kept'], row['reason'] = False, 'no-golfer-tag' if not names else 'several-golfer-tags'
                    row['reasonDetail'] = 'session has no golfer name tag' if not names else 'session tagged with more than one golfer'
                elif parsed['exclude']:
                    row['kept'], row['reason'], row['reasonDetail'] = False, 'excluded-no-specs', parsed['exclude']
                elif parsed['template'] and (parsed['templateMissing'] or parsed['unknownTags']):
                    row['kept'], row['reason'] = False, 'incomplete-tags'
                    row['reasonDetail'] = '; '.join(x for x in [
                        'missing ' + ', '.join(parsed['templateMissing']) if parsed['templateMissing'] else '',
                        'not recognized: ' + ', '.join(parsed['unknownTags']) if parsed['unknownTags'] else ''] if x)
                report_rows.append(row)
        split_sessions(report_rows)
        apply_rules(report_rows)
        env = d.get('Environment') or {}
        sources.append({
            'source': src, 'reportHash': rhash,
            'date': (d.get('Time') or '')[:10], 'provider': 'TrackMan',
            'conditions': {'altitudeM': r(env.get('Altitude'), 0), 'temperatureC': r(env.get('Temperature'), 1),
                           'ball': (d.get('StrokeGroups') or [{}])[0].get('Ball')},
            'sessions': len(d.get('StrokeGroups', [])), 'golfers': len(golfer_ids),
            'strokes': len(report_rows), 'kept': sum(x['kept'] for x in report_rows),
            'removedByReason': {k: sum(1 for x in report_rows if x['reason'] == k)
                                for k in sorted({x['reason'] for x in report_rows if x['reason']})},
        })
        rows += report_rows
    return rows, sources


def split_sessions(rows):
    """A session hit by several golfers (an owner override): give each shot to
    the listed golfer whose driver club speed elsewhere in the report is nearest."""
    for x in rows:
        if not x.get('splitAmong') or x['clubMph'] is None:
            continue
        meds = {}
        for g in x['splitAmong']:
            v = med([y['clubMph'] for y in rows if y['golfer'] == g and y['clubType'] == x['clubType']
                     and not y.get('splitAmong') and y['clubMph'] is not None])
            if v is not None:
                meds[g] = v
        if meds:
            x['golfer'] = min(meds, key=lambda g: abs(meds[g] - x['clubMph']))


def apply_rules(rows):
    def mark(x, why, detail=''):
        if x['kept']:
            x['kept'], x['reason'], x['reasonDetail'] = False, why, detail
    for x in rows:
        if x['clubMph'] is None or x['ballMph'] is None:
            mark(x, 'no-club-data', 'partial read: no club speed or ball speed')
        elif x['clubType'] in WOODS and x['launchDeg'] is not None and x['launchDeg'] < TOPPED_LAUNCH:
            mark(x, 'topped', f"launch {x['launchDeg']}°, under 3°")
    key = lambda x: (x['golfer'], x['clubType'])
    groups = {}
    for x in rows:
        if x['kept']:
            groups.setdefault(key(x), []).append(x)
    for g, xs in groups.items():
        m = med([x['clubMph'] for x in xs])
        for x in xs:
            if abs(x['clubMph'] - m) / m > SPEED_BAND:
                mark(x, 'off-golfer-speed', f"club speed {x['clubMph']} mph vs this golfer's {m:.1f} mph: another golfer or not a full swing")
    for g, xs in groups.items():
        xs = [x for x in xs if x['kept']]
        ms = med([x['smash'] for x in xs])
        for x in xs:
            if x['smash'] is not None and ms is not None and x['smash'] < ms - SMASH_DROP:
                mark(x, 'mishit', f"smash {x['smash']} vs this golfer's {ms:.2f}")
    setups = {}
    for x in rows:
        if x['kept']:
            setups.setdefault((x['golfer'], x['setupId']), []).append(x)
    for xs in setups.values():
        if len(xs) >= 4:
            for k in ('ballMph', 'launchDeg', 'spinRpm'):
                vals = [x[k] for x in xs if x[k] is not None]
                for x in xs:
                    if x['kept'] and x[k] is not None and robust_z(x[k], vals, MAD_FLOOR[k]) > ROBUST_Z:
                        mark(x, 'stat-outlier', f"{k} {x[k]} is more than {ROBUST_Z} robust SDs from this setup's median")
        xs = [x for x in xs if x['kept']]
        mc, mb, ml = med([x['carryYd'] for x in xs]), med([x['ballMph'] for x in xs]), med([x['launchDeg'] for x in xs])
        for x in xs:
            if (mc and x['carryYd'] is not None and x['carryYd'] < CARRY_ANOMALY * mc and abs(x['ballMph'] - mb) / mb <= 0.03
                    and ml is not None and x['launchDeg'] is not None and abs(x['launchDeg'] - ml) <= 2.5):
                x['carryExcluded'] = True


METRICS = ['clubMph', 'ballMph', 'smash', 'launchDeg', 'spinRpm', 'spinAxisDeg', 'attackDeg', 'dynamicLoftDeg',
           'spinLoftDeg', 'clubPathDeg', 'faceToPathDeg', 'carryYd', 'totalYd', 'carrySideYd', 'apexFt', 'descentDeg']


def summarize(rows, sources):
    kept = [x for x in rows if x['kept']]
    setups = {}
    for x in rows:
        if x['golfer'] is None or x['reason'] == 'excluded-no-specs':
            continue
        s = setups.setdefault((x['golfer'], x['setupId']), {'golfer': x['golfer'], 'setupId': x['setupId'], 'setup': x['setup'],
                                                             'clubType': x['clubType'], 'head': x['head'], 'shaft': x['shaft'],
                                                             'shots': 0, 'kept': 0, 'removed': {}})
        s['shots'] += 1
        if x['kept']:
            s['kept'] += 1
        else:
            s['removed'][x['reason']] = s['removed'].get(x['reason'], 0) + 1
    for (g, sid), s in setups.items():
        xs = [x for x in kept if x['golfer'] == g and x['setupId'] == sid]
        out = {}
        for k in METRICS:
            vals = [x[k] for x in xs if not (k in ('carryYd', 'totalYd') and x['carryExcluded'])]
            out[k] = mean_sd(vals, 3 if k == 'smash' else (0 if k == 'spinRpm' else 1))
        s['metrics'] = out
        s['carryExcludedShots'] = sum(1 for x in xs if x['carryExcluded'])
        s['enoughShots'] = s['kept'] >= 3

    golfers = {}
    for x in kept:
        if x['clubType'] == 'driver' and x['golfer']:
            golfers.setdefault(x['golfer'], []).append(x)
    profiles = []
    for g, xs in sorted(golfers.items()):
        # Club-side numbers (speed, delivery, strike, smash) leave out shots
        # TrackMan flagged as outside its club-data area; ball numbers use all.
        club_xs = [x for x in xs if not x['flagOutsideTeeArea']]
        BALL = {'ballMph', 'launchDeg', 'spinRpm'}

        def m(k, nd=1):
            v = med([x[k] for x in (xs if k in BALL else club_xs)])
            return None if v is None else round(v, nd)
        cs = m('clubMph')
        ftp = m('faceToPathDeg')
        profiles.append({
            'golfer': g, 'driverShotsKept': len(xs), 'driverShotsForClubData': len(club_xs),
            'dexterity': st.mode([x['dexterity'] for x in xs if x['dexterity']]) if any(x['dexterity'] for x in xs) else None,
            'clubMph': cs, 'clubMphSd': r(st.stdev([x['clubMph'] for x in club_xs]), 1) if len(club_xs) > 1 else None,
            'speedBand': None if cs is None else ('110+' if cs >= 110 else '100–109' if cs >= 100 else '90–99' if cs >= 90 else '80–89' if cs >= 80 else 'under 80'),
            'attackDeg': m('attackDeg'), 'dynamicLoftDeg': m('dynamicLoftDeg'), 'spinLoftDeg': m('spinLoftDeg'),
            'clubPathDeg': m('clubPathDeg'), 'faceAngleDeg': m('faceAngleDeg'), 'faceToPathDeg': ftp,
            'swingPlaneDeg': m('swingPlaneDeg'), 'swingDirDeg': m('swingDirDeg'), 'lowPointIn': m('lowPointIn'),
            'dPlaneTiltDeg': m('dPlaneTiltDeg'), 'dynamicLieDeg': m('dynamicLieDeg'), 'swingRadiusFt': m('swingRadiusFt', 2),
            'strike': {'offsetMm': m('impactOffsetMm', 0), 'heightMm': m('impactHeightMm', 0),
                       'note': 'median strike from face centre in mm, TrackMan sign convention (height + is above centre)'},
            'smash': m('smash', 3), 'ballMph': m('ballMph'), 'launchDeg': m('launchDeg'), 'spinRpm': m('spinRpm', 0),
            'shape': None if ftp is None else ('fade/slice tendency' if ftp > 1.5 else 'draw/hook tendency' if ftp < -1.5 else 'neutral'),
            'tempo': None, 'tempoNote': 'TrackMan reports do not carry tempo; add when another source has it.',
        })

    shafts = {}
    for s in setups.values():
        sh = s['shaft']
        if not sh or not sh.get('modelTagged'):
            continue
        k = slug(f"{sh['brand']} {sh['model']} {sh.get('weightClassG') or ''} {(sh.get('flex') or {}).get('label') or ''}")
        e = shafts.setdefault(k, {'shaftId': k, 'brand': sh['brand'], 'model': sh['model'], 'weightClassG': sh.get('weightClassG'),
                                  'flex': sh.get('flex'), 'catalogId': sh.get('catalogId'), 'confirm': sh.get('confirm'), 'uses': []})
        prof = next((p for p in profiles if p['golfer'] == s['golfer']), None)
        e['uses'].append({'golfer': s['golfer'], 'golferProfile': None if not prof else {k2: prof[k2] for k2 in ('clubMph', 'speedBand', 'attackDeg', 'faceToPathDeg', 'shape')},
                          'setup': s['setup'], 'kept': s['kept'], 'enoughShots': s['enoughShots'],
                          'result': {k2: (s['metrics'][k2] or {}).get('mean') for k2 in ('ballMph', 'smash', 'launchDeg', 'spinRpm', 'carryYd', 'apexFt', 'descentDeg')} |
                                    {'carrySideSdYd': (s['metrics']['carrySideYd'] or {}).get('sd')}})
    return list(setups.values()), profiles, sorted(shafts.values(), key=lambda e: e['shaftId'])


TRAJ = []


def main(paths):
    rows, sources = build(paths)
    setups, profiles, shafts = summarize(rows, sources)
    lead = ['source', 'session', 'shot', 'golfer', 'clubType', 'setupId', 'setup', 'kept', 'reason', 'reasonDetail', 'carryExcluded']
    cols = lead + [k for k in rows[0] if k not in lead + ['head', 'shaft', 'splitAmong']]
    with open(HERE / 'strokes.csv', 'w', newline='') as f:
        w = csv.DictWriter(f, fieldnames=cols, extrasaction='ignore')
        w.writeheader()
        for x in rows:
            w.writerow(x)
    (HERE / 'setups.json').write_text(json.dumps(sorted(setups, key=lambda s: (s['golfer'], s['setupId'])), indent=2))
    (HERE / 'golfers.json').write_text(json.dumps(profiles, indent=2))
    (HERE / 'shafts.json').write_text(json.dumps(shafts, indent=2))
    (HERE / 'sources.json').write_text(json.dumps(sources, indent=2))
    with open(HERE / 'trajectories.jsonl', 'w') as f:
        for t in TRAJ:
            f.write(json.dumps(t, separators=(',', ':')) + '\n')
    for s in sources:
        print(f"{s['source']} {s['date']}: {s['sessions']} sessions, {s['golfers']} golfers, {s['strokes']} shots, {s['kept']} kept")
        for k, v in s['removedByReason'].items():
            print(f"   removed {v}: {k}")
    review = sorted({(x['session'], x['reasonDetail']) for x in rows if x['reason'] == 'incomplete-tags'})
    if review:
        print('Set aside for review (fix the tags or add the equipment to normalization.json):')
        for sess, why in review:
            print(f"   {sess}: {why}")


if __name__ == '__main__':
    if len(sys.argv) < 2:
        sys.exit(__doc__)
    main(sys.argv[1:])
