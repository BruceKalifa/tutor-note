# 앱 아이콘과 안드로이드 아이콘·시작 화면 그림을 만들어요. 사용: python3 scripts/make-icons.py site/icons android-res
import os, re, sys
from PIL import Image, ImageDraw
# 로고 모양은 site/icons/icon.svg 한 곳에만 있어요. 여기서는 그 모양을 읽어 여러 크기로 그려요
SVG=open(os.path.join(os.path.dirname(os.path.abspath(__file__)),'..','site','icons','icon.svg'),encoding='utf-8').read()
def contours(d):
    out=[]; at=None
    for c,a in re.findall(r'([MLHVQCZ])([^MLHVQCZ]*)',d):
        v=[float(x) for x in re.findall(r'-?[0-9]*\.?[0-9]+',a)]
        if c=='M': out.append([(v[0],v[1])]); at=(v[0],v[1]); v=v[2:]; c='L'
        if c=='Z': continue
        if c=='H': at=(v[0],at[1]); out[-1].append(at); continue
        if c=='V': at=(at[0],v[0]); out[-1].append(at); continue
        n={'L':1,'Q':2,'C':3}[c]*2
        for i in range(0,len(v),n):
            P=[at]+[(v[j],v[j+1]) for j in range(i,i+n,2)]
            for k in range(1,2 if n==2 else 9):
                q,u=P,k/(1 if n==2 else 8)
                while len(q)>1: q=[(m[0]*(1-u)+w[0]*u,m[1]*(1-u)+w[1]*u) for m,w in zip(q,q[1:])]
                out[-1].append(q[0])
            at=P[-1]
    return out
def area(p): return sum(m[0]*w[1]-w[0]*m[1] for m,w in zip(p,p[1:]+p[:1]))/2
SHAPES=[(c,sorted(contours(d),key=lambda p:-abs(area(p)))) for c,d in re.findall(r'<path fill="(#[0-9a-f]+)" d="([^"]+)"',SVG)]
def draw(size, maskable, bg=True, scale=None):
    S=4; W=size*S; k=W/512
    im=Image.new('RGBA',(W,W),(255,255,255,0)); d=ImageDraw.Draw(im)
    if not bg: pass
    elif maskable: d.rectangle([0,0,W,W],fill='#ffffff')
    else: d.rounded_rectangle([0,0,W-1,W-1],radius=112*k,fill='#ffffff')
    sc=scale or (.78 if maskable else 1)
    for c,cs in SHAPES:
        m=Image.new('L',(W,W),0); md=ImageDraw.Draw(m); way=area(cs[0])>0   # 큰 윤곽과 반대로 도는 윤곽은 구멍
        for p in cs: md.polygon([((256+(x-256)*sc)*k,(256+(y-256)*sc)*k) for x,y in p],fill=255 if (area(p)>0)==way else 0)
        im.paste(Image.new('RGBA',(W,W),c),(0,0),m)
    return im.resize((size,size),Image.LANCZOS)
out=sys.argv[1]
draw(192,False).save(out+'/icon-192.png')
draw(512,False).save(out+'/icon-512.png')
draw(512,True).save(out+'/maskable-512.png')
if len(sys.argv)>2:
    res=sys.argv[2]
    for name,leg,fg in [('mdpi',48,108),('hdpi',72,162),('xhdpi',96,216),('xxhdpi',144,324),('xxxhdpi',192,432)]:
        dd=os.path.join(res,'mipmap-'+name); os.makedirs(dd,exist_ok=True)
        draw(leg,False).save(dd+'/ic_launcher.png')
        draw(leg,True,scale=.86).save(dd+'/ic_launcher_round.png')
        draw(fg,True,bg=False,scale=.72).save(dd+'/ic_launcher_foreground.png')
    sizes={'drawable':(480,320),'drawable-land-mdpi':(480,320),'drawable-land-hdpi':(800,480),'drawable-land-xhdpi':(1280,720),'drawable-land-xxhdpi':(1600,960),'drawable-land-xxxhdpi':(1920,1280),
           'drawable-port-mdpi':(320,480),'drawable-port-hdpi':(480,800),'drawable-port-xhdpi':(720,1280),'drawable-port-xxhdpi':(960,1600),'drawable-port-xxxhdpi':(1280,1920)}
    for folder,(w,h) in sizes.items():
        dd=os.path.join(res,folder); os.makedirs(dd,exist_ok=True)
        bgim=Image.new('RGB',(w,h),'#ffffff'); n=int(min(w,h)*.34)
        ic=draw(n,False); bgim.paste(ic,((w-n)//2,(h-n)//2),ic); bgim.save(dd+'/splash.png')
    vd=os.path.join(res,'values'); os.makedirs(vd,exist_ok=True)
    open(vd+'/ic_launcher_background.xml','w').write('<?xml version="1.0" encoding="utf-8"?>\n<resources>\n    <color name="ic_launcher_background">#FFFFFF</color>\n</resources>\n')
