"""Enlarge Daniel's standing-pants pictures (489 x 1410) for the sharp maps.

Daniel (2026-12-18): "No blur clean crisp edges high resolution" and "Use
the generated pics I made you with chat". His ChatGPT pages hold nothing
sharper than 489 px, so each page is enlarged 4x with Real-ESRGAN (a photo
enlarger; nothing is redrawn) and kept at 2x for make_standing_pants.py:

    assets/reference/pants/*.webp  ->  assets/reference/pants-2x/*.webp

The two base pages are enlarged whole (about 100 s each on 4 CPU cores).
An option page only differs from its base in a few row bands, so only
those bands go through the enlarger (seconds); the rest is a plain resize
that the pipeline never reads. Cuff and zipper pages: the hem rows.

Needs torch and the weights file RealESRGAN_x4plus.pth (xinntao/Real-ESRGAN
release v0.1.0). The 4x pages are kept in the project files under
pants-reference/photos-4x/.

Run: python3 scripts/upscale_pants_photos.py RealESRGAN_x4plus.pth [4x-folder]
"""
import os, sys, time
import numpy as np
import torch, torch.nn as nn, torch.nn.functional as F
from PIL import Image, ImageFilter

ROOT = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))
SRC = os.path.join(ROOT, 'assets', 'reference', 'pants')
DST = os.path.join(ROOT, 'assets', 'reference', 'pants-2x')
class RDB(nn.Module):
    def __init__(s, nf=64, gc=32):
        super().__init__()
        s.conv1=nn.Conv2d(nf,gc,3,1,1); s.conv2=nn.Conv2d(nf+gc,gc,3,1,1); s.conv3=nn.Conv2d(nf+2*gc,gc,3,1,1)
        s.conv4=nn.Conv2d(nf+3*gc,gc,3,1,1); s.conv5=nn.Conv2d(nf+4*gc,nf,3,1,1); s.l=nn.LeakyReLU(0.2,True)
    def forward(s,x):
        x1=s.l(s.conv1(x)); x2=s.l(s.conv2(torch.cat((x,x1),1))); x3=s.l(s.conv3(torch.cat((x,x1,x2),1)))
        x4=s.l(s.conv4(torch.cat((x,x1,x2,x3),1))); x5=s.conv5(torch.cat((x,x1,x2,x3,x4),1)); return x5*0.2+x
class RRDB(nn.Module):
    def __init__(s):
        super().__init__(); s.rdb1=RDB(); s.rdb2=RDB(); s.rdb3=RDB()
    def forward(s,x): return s.rdb3(s.rdb2(s.rdb1(x)))*0.2+x
class Net(nn.Module):
    def __init__(s, nb=23):
        super().__init__()
        s.conv_first=nn.Conv2d(3,64,3,1,1); s.body=nn.Sequential(*[RRDB() for _ in range(nb)]); s.conv_body=nn.Conv2d(64,64,3,1,1)
        s.conv_up1=nn.Conv2d(64,64,3,1,1); s.conv_up2=nn.Conv2d(64,64,3,1,1); s.conv_hr=nn.Conv2d(64,64,3,1,1); s.conv_last=nn.Conv2d(64,3,3,1,1); s.l=nn.LeakyReLU(0.2,True)
    def forward(s,x):
        f=s.conv_first(x); f=f+s.conv_body(s.body(f))
        f=s.l(s.conv_up1(F.interpolate(f,scale_factor=2,mode='nearest'))); f=s.l(s.conv_up2(F.interpolate(f,scale_factor=2,mode='nearest')))
        return s.conv_last(s.l(s.conv_hr(f)))
def load(weights):
    m=Net(); sd=torch.load(weights,map_location='cpu'); m.load_state_dict(sd.get('params_ema',sd.get('params',sd))); return m.eval()
def up(m, im, tile=256, pad=16):
    a=torch.from_numpy(np.asarray(im.convert('RGB')).astype(np.float32)/255).permute(2,0,1)[None]
    _,_,H,W=a.shape; out=torch.zeros(1,3,H*4,W*4)
    with torch.no_grad():
        for y in range(0,H,tile):
            for x in range(0,W,tile):
                y0=max(0,y-pad); x0=max(0,x-pad); y1=min(H,y+tile+pad); x1=min(W,x+tile+pad)
                o=m(a[:,:,y0:y1,x0:x1])
                ye=min(H,y+tile); xe=min(W,x+tile)
                out[:,:,y*4:ye*4,x*4:xe*4]=o[:,:,(y-y0)*4:(ye-y0)*4,(x-x0)*4:(xe-x0)*4]
    return Image.fromarray((out[0].clamp(0,1).permute(1,2,0).numpy()*255+0.5).astype(np.uint8))


def main():
    weights = sys.argv[1]
    out4 = sys.argv[2] if len(sys.argv) > 2 else None
    os.makedirs(DST, exist_ok=True)
    if out4: os.makedirs(out4, exist_ok=True)
    torch.set_num_threads(4)
    m = load(weights)
    L = lambda n: np.asarray(Image.open(f'{SRC}/{n}.webp').convert('L')).astype(np.int16)
    for n in sorted(f[:-5] for f in os.listdir(SRC) if f.endswith('.webp')):
        t = time.time()
        im = Image.open(f'{SRC}/{n}.webp').convert('RGB')
        if n in ('f-base', 'b-base'):
            big = up(m, im)
        else:
            d = np.abs(L(n) - L('f-base' if n.startswith('f-') else 'b-base'))
            d = np.asarray(Image.fromarray((d > 10).astype(np.uint8) * 255).filter(ImageFilter.MinFilter(3))) > 0
            ys = np.unique(np.nonzero(d)[0])
            if n.startswith('f-cuff') or n.startswith('f-zip'): ys = np.arange(1180, 1410)
            big = im.resize((im.width * 4, im.height * 4), Image.LANCZOS)
            if len(ys):
                bands = []; s = p = ys[0]
                for y in ys[1:]:
                    if y - p > 60: bands.append((s, p)); s = y
                    p = y
                bands.append((s, p))
                for a, b in bands:
                    y0 = max(0, a - 28); y1 = min(im.height, b + 29)
                    big.paste(up(m, im.crop((0, y0, im.width, y1))), (0, y0 * 4))
        if out4: big.save(f'{out4}/{n}.png')
        big.resize((im.width * 2, im.height * 2), Image.LANCZOS).save(f'{DST}/{n}.webp', quality=95, method=6)
        print(n, round(time.time() - t, 1), flush=True)


if __name__ == '__main__':
    main()
