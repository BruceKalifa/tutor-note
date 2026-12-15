# 앱 아이콘과 안드로이드 아이콘·시작 화면 그림을 만들어요. 사용: python3 scripts/make-icons.py site/icons android-res
import sys
from PIL import Image, ImageDraw
def bez(p0,p1,p2,p3,n=120):
    out=[]
    for i in range(n+1):
        t=i/n; u=1-t
        out.append((u**3*p0[0]+3*u*u*t*p1[0]+3*u*t*t*p2[0]+t**3*p3[0], u**3*p0[1]+3*u*u*t*p1[1]+3*u*t*t*p2[1]+t**3*p3[1]))
    return out
def draw(size, maskable, bg=True, scale=None):
    S=4; W=size*S; k=W/512
    im=Image.new('RGBA',(W,W),(0,0,0,0)); d=ImageDraw.Draw(im)
    if not bg: pass
    elif maskable: d.rectangle([0,0,W,W],fill='#e8f3f6')
    else: d.rounded_rectangle([0,0,W-1,W-1],radius=112*k,fill='#e8f3f6')
    sc=scale or (.72 if maskable else 1)
    T=lambda x,y:((256+(x-256)*sc)*k,(256+(y-256)*sc)*k)
    L=lambda v:max(1,int(v*k*sc))
    d.rounded_rectangle([*T(120,86),*T(392,426)],radius=34*k*sc,fill='#ffffff',outline='#24566e',width=L(14))
    for y,x2 in [(168,344),(220,344),(272,280)]:
        d.line([T(168,y),T(x2,y)],fill='#cfe0e8',width=L(12))
        for x in (168,x2):
            cx,cy=T(x,y); r=L(12)/2; d.ellipse([cx-r,cy-r,cx+r,cy+r],fill='#cfe0e8')
    pts=bez((170,352),(204,342),(224,278),(258,278))+bez((258,278),(292,278),(280,334),(342,300))[1:]
    pts=[T(*p) for p in pts]
    w=L(24); r=w/2
    dense=[]
    for a,b in zip(pts,pts[1:]):
        for i in range(8): t=i/8; dense.append((a[0]+(b[0]-a[0])*t,a[1]+(b[1]-a[1])*t))
    dense.append(pts[-1])
    for p in dense: d.ellipse([p[0]-r,p[1]-r,p[0]+r,p[1]+r],fill='#2f7fb5')
    cx,cy=T(382,122); r=36*k*sc; d.ellipse([cx-r,cy-r,cx+r,cy+r],fill='#ff7a59')
    return im.resize((size,size),Image.LANCZOS)
out=sys.argv[1]
draw(192,False).save(out+'/icon-192.png')
draw(512,False).save(out+'/icon-512.png')
draw(512,True).save(out+'/maskable-512.png')
if len(sys.argv)>2:
    import os
    res=sys.argv[2]
    for name,leg,fg in [('mdpi',48,108),('hdpi',72,162),('xhdpi',96,216),('xxhdpi',144,324),('xxxhdpi',192,432)]:
        dd=os.path.join(res,'mipmap-'+name); os.makedirs(dd,exist_ok=True)
        draw(leg,False).save(dd+'/ic_launcher.png')
        draw(leg,True,scale=.9).save(dd+'/ic_launcher_round.png')
        draw(fg,True,bg=False,scale=.95).save(dd+'/ic_launcher_foreground.png')
    sizes={'drawable':(480,320),'drawable-land-mdpi':(480,320),'drawable-land-hdpi':(800,480),'drawable-land-xhdpi':(1280,720),'drawable-land-xxhdpi':(1600,960),'drawable-land-xxxhdpi':(1920,1280),
           'drawable-port-mdpi':(320,480),'drawable-port-hdpi':(480,800),'drawable-port-xhdpi':(720,1280),'drawable-port-xxhdpi':(960,1600),'drawable-port-xxxhdpi':(1280,1920)}
    for folder,(w,h) in sizes.items():
        dd=os.path.join(res,folder); os.makedirs(dd,exist_ok=True)
        bgim=Image.new('RGB',(w,h),'#f3f7f9'); n=int(min(w,h)*.34)
        ic=draw(n,False); bgim.paste(ic,((w-n)//2,(h-n)//2),ic); bgim.save(dd+'/splash.png')
    vd=os.path.join(res,'values'); os.makedirs(vd,exist_ok=True)
    open(vd+'/ic_launcher_background.xml','w').write('<?xml version="1.0" encoding="utf-8"?>\n<resources>\n    <color name="ic_launcher_background">#E8F3F6</color>\n</resources>\n')
