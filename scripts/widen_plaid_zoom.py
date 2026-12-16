# Makes assets/fabric-zoom-wide-<code>.avif for Plaid fabrics whose photo shows a
# full box each way: the real zoom photo, lighting evened out, repeated seamlessly
# at its own box spacing in both directions so the close-up shows 2x the cloth.
# (Daniel 2026-12-16: "more zoomed out to see the spacing of the boxes".)
# Periods were measured from each photo (repeat of the overcheck lines, checked by
# eye). Plaids whose photo shows only one line in a direction are NOT listed: their
# real spacing is unknown, so repeating them would invent it.
# Run from the repo root:  python3 scripts/widen_plaid_zoom.py <outdir>
# Reads the ORIGINAL fabric-zoom-<code>.avif files.
import re, sys, numpy as np
from PIL import Image, ImageFilter
OUT=sys.argv[1]; FACT=2.0
# code: (dx, sideways drift per dx, dy, sideways drift per dy), in 1200 px photo pixels
PERIODS={
  "26SU076.DBV405A": (518, 0, 538, 0),  # Cobalt Check,
  "26SU077.DBV404A": (532, 0, 566, -2),  # Royal Blue Windowpane,
  "26SU074.DGG1131": (458, 2, 588, 0),  # Navy Check,
  "26SU338.DEB513A": (530, 0, 639, 0),  # Charcoal Check,
  "26SU075.DBV406A": (506, 6, 502, 0),  # Espresso Windowpane,
  "26SU089.DZZ0004": (536, -2, 628, 0),  # Olive Glen Check
}
src=open('catalog.js').read()
zm=dict(re.findall(r'"([^"]+)": \{ sprite: "([^"]+)"',src))
def blur(a,s): return np.asarray(Image.fromarray(np.clip(a,0,255).astype(np.uint8)).filter(ImageFilter.GaussianBlur(s)),float)
def hp(a): return a-blur(a,25)
F=24
def calm(prof,lag,n,m=30):
  sm=np.convolve(prof,np.ones(21)/21,'same')
  return min(range(m,n-lag-F-m),key=lambda x: sm[x]+sm[x+lag])
def tile_x(a,dx,ox,TW,x0):
  H=a.shape[0]; seg0=a[:,x0:x0+dx+F]; reps=int(np.ceil(TW/dx))+1
  w1=np.zeros((H,reps*dx+F,3)); w=np.linspace(0,1,F)[None,:,None]
  for k in range(reps):
    s=k*dx; seg=np.roll(seg0,k*ox,axis=0)
    if k: seg[:,:F]=w1[:,s:s+F]*(1-w)+seg[:,:F]*w
    w1[:,s:s+dx+F]=seg
  return w1[:,:TW]
for n,(dx,ox,dy,oy) in PERIODS.items():
  orig='./assets/fabric-zoom-'+n.lower().replace('.','-')+'.avif'
  code=n.lower().replace('.','-')
  a=np.asarray(Image.open(orig[2:]).convert('RGB'),float)
  Lr=a.mean(2); a=np.clip(a*(Lr.mean()/np.maximum(blur(Lr,140),1))[:,:,None],0,255)
  H,W=Lr.shape; T=int(1200*FACT); M=abs(ox)*4+60
  g=np.abs(hp(a.mean(2)))
  w1=tile_x(a,dx,ox,T+400,calm(g[M:H-M].mean(0),dx,W))
  b=np.transpose(w1,(1,0,2))
  w2=tile_x(b,dy,oy,T,calm(np.abs(hp(b.mean(2))).mean(0),dy,H))
  out=np.transpose(w2,(1,0,2)); cx=(out.shape[1]-T)//2; out=out[:T,cx:cx+T]
  img=Image.fromarray(np.clip(out,0,255).astype(np.uint8)).resize((1200,1200),Image.LANCZOS)
  img.save(f'{OUT}/fabric-zoom-wide-{code}.avif',quality=58)
  print(n,flush=True)
