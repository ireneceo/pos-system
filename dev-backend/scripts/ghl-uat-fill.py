"""GHL 시험 양식(xlsx) 채우기 — 원본을 복사해 빈 칸에만 값을 넣는다. scripts/ghl-uat-export.js 가 부른다.
사용: python3 -I ghl-uat-fill.py <양식> <결과> < 값.json      (표준 라이브러리만)
줄은 케이스 번호·머리 글자로 찾는다(행 번호 고정 아님). 서식은 그대로 두고, 긴 원문 칸만 줄바꿈을 켠다. 서명란 무접촉."""
import json, re, sys, zipfile
from xml.sax.saxutils import escape

src, dst = sys.argv[1], sys.argv[2]
data = json.load(sys.stdin)
LIMIT = 32000  # 엑셀 한 칸 글자 한도 32767

zin = zipfile.ZipFile(src)
files = {i.filename: zin.read(i.filename) for i in zin.infolist()}
text = lambda n: files[n].decode('utf-8')
shared = [''.join(re.findall(r'<t(?:\s[^>]*)?>([^<]*)</t>', si)) for si in re.findall(r'<si>(.*?)</si>', text('xl/sharedStrings.xml'), re.S)]

styles = text('xl/styles.xml')
xfs = re.search(r'<cellXfs count="(\d+)">(.*?)</cellXfs>', styles, re.S)
xf = re.findall(r'<xf\b[^>]*?/>|<xf\b.*?</xf>', xfs.group(2), re.S)
wrapped = {}
def wrap_style(s):
    """같은 서식 + 줄바꿈·위쪽 맞춤."""
    if s not in wrapped:
        attrs = re.match(r'<xf\b([^>]*?)/?>', xf[s]).group(1)
        attrs = re.sub(r'\sapplyAlignment="\d"', '', attrs)
        xf.append('<xf%s applyAlignment="1"><alignment vertical="top" wrapText="1"/></xf>' % attrs)
        wrapped[s] = len(xf) - 1
    return wrapped[s]

def clip(lines):
    full = '\n'.join(lines)
    if len(full) <= LIMIT:
        return full
    head, tail = list(lines), []
    while len('\n'.join(head + tail)) > LIMIT - 80 and len(head) > 1:
        head.pop(len(head) // 2)
    cut = len(lines) - len(head)
    mid = (len(head) + 1) // 2
    return '\n'.join(head[:mid] + ['... (%d more messages, not shown: cell size limit)' % cut] + head[mid:])

col = lambda ref: re.match(r'[A-Z]+', ref).group(0)
def value(cell):
    v = re.search(r'<v>([^<]*)</v>', cell)
    if not v: return None
    return shared[int(v.group(1))] if ' t="s"' in cell else v.group(1)

def put(row, ref, val, wrap=False):
    """빈 칸에만 넣는다. 칸이 없으면 제자리에 만든다."""
    cells = re.findall(r'<c\b[^>]*?/>|<c\b.*?</c>', row, re.S)
    old = next((c for c in cells if re.search(r'\sr="%s"' % ref, c)), None)
    if old is not None and value(old) is not None:
        raise SystemExit('이미 값이 있는 칸: ' + ref)
    s = re.search(r'\ss="(\d+)"', old) if old else None
    sid = int(s.group(1)) if s else None
    if wrap: sid = wrap_style(sid or 0)
    new = '<c r="%s"%s t="inlineStr"><is><t xml:space="preserve">%s</t></is></c>' % (ref, '' if sid is None else ' s="%d"' % sid, escape(str(val)))
    if old: return row.replace(old, new, 1)
    before = [c for c in cells if (len(col(r := re.search(r'\sr="([A-Z]+\d+)"', c).group(1))), col(r)) < (len(col(ref)), col(ref))]
    if before: return row.replace(before[-1], before[-1] + new, 1)
    return re.sub(r'(<row\b[^>]*?>)', lambda m: m.group(1) + new, row, count=1)

def each_row(name, fn):
    files[name] = re.sub(r'<row\b[^>]*?[^/]>.*?</row>', lambda m: fn(m.group(0), re.search(r'\sr="(\d+)"', m.group(0)).group(1)), text(name), flags=re.S).encode('utf-8')

def key_of(row, ref):
    c = re.search(r'<c r="%s"[^>]*?[^/]>.*?</c>' % ref, row, re.S)
    v = value(c.group(0)) if c else None
    if v is None: return None, None
    try: return '%.1f' % float(v), v
    except ValueError: return None, v

done1, done2 = set(), set()
def sheet1(row, n):
    num, label = key_of(row, 'A' + n)
    if data['header'].get(label):
        return put(row, 'B' + n, data['header'][label])
    c = data['cases'].get(num)
    # 1.0·2.0 같은 제목 줄은 cases 에 없어 지나간다
    if c:
        done1.add(num)
        for L, k in (('F', 'result'), ('G', 'product'), ('H', 'terminal_invoice'), ('I', 'ecr_invoice'), ('J', 'txn_ref')):
            row = put(row, L + n, c[k])
    return row
def sheet2(row, n):
    num, _ = key_of(row, 'B' + n)
    c = data['cases'].get(num)
    if c:
        done2.add(num)
        row = put(row, 'C' + n, clip(c['request']), True)
        row = put(row, 'D' + n, clip(c['response']), True)
    return row
each_row('xl/worksheets/sheet1.xml', sheet1)
each_row('xl/worksheets/sheet2.xml', sheet2)
want = set(data['cases'])
if done1 != want or done2 != want:
    raise SystemExit('양식에서 줄을 못 찾음: %s' % sorted((want - done1) | (want - done2)))
files['xl/styles.xml'] = (styles[:xfs.start()] + '<cellXfs count="%d">%s</cellXfs>' % (len(xf), ''.join(xf)) + styles[xfs.end():]).encode('utf-8')
with zipfile.ZipFile(dst, 'w', zipfile.ZIP_DEFLATED) as z:
    for i in zin.infolist():
        z.writestr(i.filename, files[i.filename])
