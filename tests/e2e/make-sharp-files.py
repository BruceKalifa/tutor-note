# sharp.mjs에 쓸 시험용 PDF·사진을 만들어요: python tests/e2e/make-sharp-files.py <폴더>  (PyMuPDF가 있어야 해요)
import sys, os
import pymupdf as f
o=sys.argv[1].rstrip('/\\')+'/'; os.makedirs(o,exist_ok=True)
def doc(n,wide=False):
    d=f.open()
    for i in range(n):
        p=d.new_page(width=842 if wide else 595,height=595 if wide else 842)
        p.insert_text((50,80),f"Page {i+1} SECRET{i+1}",fontsize=20)
        for k in range(30): p.insert_text((50,120+k*(12 if wide else 22)),f"{k+1}. f(x) = x^2 + {k}x - {i}, find the limit when x goes to {k}/7",fontsize=9)
        p.insert_text((300,80),"한글 문제 풀이",fontname="korea",fontsize=14)
        for k in range(20): p.draw_line((50+k*20,700 if not wide else 520),(60+k*20,740 if not wide else 560),width=.3)
    return d
d=doc(14); d.save(o+'plain.pdf')                       # 옛 목차
d.save(o+'objstm.pdf',garbage=3,deflate=True,use_objstms=1)   # 새 목차·묶음
d.save(o+'enc.pdf',encryption=f.PDF_ENCRYPT_AES_256,owner_pw='x',user_pw='')
d=doc(3); p=d[1]; p.set_rotation(90); d[0].add_highlight_annot(f.Rect(50,110,300,130)); d[0].add_freetext_annot(f.Rect(300,200,500,240),"memo",fontsize=12)
pm=f.Pixmap(f.csRGB,f.IRect(0,0,800,600)); pm.set_rect(pm.irect,(30,120,200)); pm.set_rect(f.IRect(100,100,300,300),(250,200,10)); d[2].insert_image(f.Rect(100,300,400,500),pixmap=pm)
d.save(o+'annot.pdf',deflate=True)
d.save(o+'inc.pdf'); e=f.open(o+'inc.pdf'); e[0].insert_text((50,60),"ADDED later",fontsize=10); e.save(o+'inc.pdf',incremental=True,encryption=f.PDF_ENCRYPT_KEEP)
doc(2,True).save(o+'wide.pdf',deflate=True)
# 사진: 가는 줄무늬
pm=f.Pixmap(f.csRGB,f.IRect(0,0,3600,2700)); pm.clear_with(255)
for x in range(0,3600,12): pm.set_rect(f.IRect(x,0,x+4,2700),(20,20,20))
open(o+'photo.png','wb').write(pm.tobytes('png'))
