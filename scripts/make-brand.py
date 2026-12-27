# 앱 이름 글자와 아이콘 모양을 만들어요: python scripts/make-brand.py 이름 <NotoSerifKR-VF.ttf>
# 글꼴은 Noto Serif KR(OFL). 글꼴 파일은 넣지 않고 쓰는 글자의 모양만 SVG로 남겨요. 그다음 make-icons.py를 돌려요
import os, sys
from fontTools.ttLib import TTFont
from fontTools.varLib.instancer import instantiateVariableFont
from fontTools.pens.svgPathPen import SVGPathPen
from fontTools.pens.transformPen import TransformPen
from fontTools.pens.boundsPen import BoundsPen
name, font = sys.argv[1:3]
OUT = os.path.join(os.path.dirname(os.path.abspath(__file__)), '..', 'site', 'icons')
INK, RED = '#141414', '#e0322b'
F = instantiateVariableFont(TTFont(font), {'wght': 600}); gs, cmap = F.getGlyphSet(), F.getBestCmap()
def bounds(ch): b = BoundsPen(gs); gs[cmap[ord(ch)]].draw(b); return b.bounds
def path(ch, s, x, y): p = SVGPathPen(gs, ntos=lambda v: f'{v:.1f}'.rstrip('0').rstrip('.')); gs[cmap[ord(ch)]].draw(TransformPen(p, (s, 0, 0, -s, x, y))); return p.getCommands()
def save(f, t): open(os.path.join(OUT, f), 'w', encoding='utf-8', newline='\n').write(t)
# 이름 글자 (글자 사이를 조금 좁게)
x, parts, boxes = 0, [], []
for ch in name:
    b = bounds(ch); parts.append(path(ch, 1, x, 0)); boxes.append((b[0] + x, -b[3], b[2] + x, -b[1])); x += gs[cmap[ord(ch)]].width * .94
l, t, r, b = min(q[0] for q in boxes), min(q[1] for q in boxes), max(q[2] for q in boxes), max(q[3] for q in boxes)
save('wordmark.svg', f'<svg xmlns="http://www.w3.org/2000/svg" viewBox="{l:.0f} {t:.0f} {r-l:.0f} {b-t:.0f}"><path fill="{INK}" d="{"".join(parts)}"/></svg>\n')
# 아이콘: 공책의 빨간 세로줄과 첫 글자
b = bounds(name[0]); s = 262 / max(b[2] - b[0], b[3] - b[1]); cx, cy = 292, 256
g = path(name[0], s, cx - (b[0] + b[2]) / 2 * s, cy + (b[1] + b[3]) / 2 * s)
body = f'<path fill="{RED}" d="M116 -400L126 -400L126 912L116 912Z"/>\n  <path fill="{INK}" d="{g}"/>'
save('icon.svg', f'<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 512 512">\n  <rect width="512" height="512" rx="112" fill="#fff"/>\n  {body}\n</svg>\n')
save('maskable.svg', f'<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 512 512">\n  <rect width="512" height="512" fill="#fff"/>\n  <g transform="translate(256 256) scale(.78) translate(-256 -256)">\n  {body}\n  </g>\n</svg>\n')
