# Renders the default ("Solid") light cycle into web/favicon/ (ico + pngs) with a small numpy software rasterizer.
# Run from the repo root: python web/tools/render-favicon.py   (needs numpy + Pillow; optional --debug DIR for raw renders)
import argparse, os, sys
import numpy as np
from PIL import Image

ROOT = os.path.abspath(os.path.join(os.path.dirname(__file__), '..', '..'))
PLAYER = np.array([255, 136, 0], np.float32)  # default player colour (orange)


def load_obj(path):
    v, vt, faces = [], [], []
    for line in open(path):
        p = line.split()
        if not p:
            continue
        if p[0] == 'v':
            v.append([float(x) for x in p[1:4]])
        elif p[0] == 'vt':
            vt.append([float(x) for x in p[1:3]])
        elif p[0] == 'f':
            idx = [[int(s) - 1 if s else -1 for s in (c.split('/') + ['', ''])[:2]] for c in p[1:]]
            for k in range(1, len(idx) - 1):
                faces.append([idx[0], idx[k], idx[k + 1]])
    v = np.array(v, np.float32)
    f = np.array(faces, np.int64)  # (n,3,2): vertex idx, uv idx
    if vt and (f[:, :, 1] >= 0).all():
        uv = np.array(vt, np.float32)[f[:, :, 1]]
        uv[..., 1] = 1 - uv[..., 1]  # OBJ origin bottom-left -> image rows
    else:
        # engine (rModel.cpp) fallback: planar x/z projection, origin top-left
        mn, mx = v.min(0), v.max(0)
        tri = v[f[:, :, 0]]
        uv = np.stack([(tri[..., 0] - mn[0]) / (mx[0] - mn[0]), (mx[2] - tri[..., 2]) / (mx[2] - mn[2])], -1)
    return v[f[:, :, 0]], uv


def load_skin(path):
    a = np.array(Image.open(path).convert('RGBA')).astype(np.float32)
    al = a[..., 3:4]
    # gTextureCycle::ProcessImage: transparent parts take the player colour
    return (al * a[..., :3] + (255 - al) * PLAYER) / 256.0


def assemble():
    m = lambda n: os.path.join(ROOT, 'models', 'solid_%s.obj' % n)
    body = load_skin(os.path.join(ROOT, 'textures', 'solid_cycle_body.png'))
    wheel = load_skin(os.path.join(ROOT, 'textures', 'solid_cycle_wheel.png'))
    parts = []
    for name, off, tex, lit in (('body', (0, 0, 0), body, False),
                                ('rear', (0, 0, .44), wheel, True),
                                ('front', (2.29, 0, .44), wheel, True)):
        tri, uv = load_obj(m(name))
        tri = tri + np.array(off, np.float32) + np.array([-1.95, 0, 0], np.float32)
        parts.append((tri, uv, tex, lit))
    return parts


def view_matrix(yaw_deg, pitch_deg):
    # camera looks at the cycle from the front-left side, a little above (z up, x forward)
    y, p = np.radians(yaw_deg), np.radians(pitch_deg)
    d = np.array([np.cos(p) * np.cos(y), np.cos(p) * np.sin(y), np.sin(p)])  # direction towards camera
    fwd = -d
    right = np.cross(fwd, [0, 0, 1]); right /= np.linalg.norm(right)
    up = np.cross(right, fwd)
    return np.stack([right, up, d]).astype(np.float32)  # rows: screen x, screen y, depth (towards camera)


def render(parts, size, R, ss=4):
    S = size * ss
    allv = np.concatenate([p[0].reshape(-1, 3) for p in parts]) @ R.T
    lo, hi = allv[:, :2].min(0), allv[:, :2].max(0)
    scale = (S * 0.96) / (hi - lo).max()
    centre = (lo + hi) / 2
    col = np.zeros((S, S, 3), np.float32)
    alpha = np.zeros((S, S), np.float32)
    zbuf = np.full((S, S), -np.inf, np.float32)
    light = np.array([-0.3, 0.5, 0.8], np.float32); light /= np.linalg.norm(light)
    for tri, uv, tex, lit in parts:
        cv = tri @ R.T  # camera space
        n = np.cross(cv[:, 1] - cv[:, 0], cv[:, 2] - cv[:, 0])
        n /= np.linalg.norm(n, axis=1, keepdims=True) + 1e-12
        sx = (cv[..., 0] - centre[0]) * scale + S / 2
        sy = S / 2 - (cv[..., 1] - centre[1]) * scale
        th, tw = tex.shape[:2]
        for i in range(len(cv)):
            x0, y0 = sx[i], sy[i]
            minx, maxx = max(int(np.floor(x0.min())), 0), min(int(np.ceil(x0.max())), S - 1)
            miny, maxy = max(int(np.floor(y0.min())), 0), min(int(np.ceil(y0.max())), S - 1)
            if minx > maxx or miny > maxy:
                continue
            area = (x0[1] - x0[0]) * (y0[2] - y0[0]) - (x0[2] - x0[0]) * (y0[1] - y0[0])
            if abs(area) < 1e-9:
                continue
            X, Y = np.meshgrid(np.arange(minx, maxx + 1) + .5, np.arange(miny, maxy + 1) + .5)
            w0 = ((x0[1] - X) * (y0[2] - Y) - (x0[2] - X) * (y0[1] - Y)) / area
            w1 = ((x0[2] - X) * (y0[0] - Y) - (x0[0] - X) * (y0[2] - Y)) / area
            w2 = 1 - w0 - w1
            inside = (w0 >= -1e-6) & (w1 >= -1e-6) & (w2 >= -1e-6)
            if not inside.any():
                continue
            z = w0 * cv[i, 0, 2] + w1 * cv[i, 1, 2] + w2 * cv[i, 2, 2]
            zb = zbuf[miny:maxy + 1, minx:maxx + 1]
            ok = inside & (z > zb)
            if not ok.any():
                continue
            u = w0 * uv[i, 0, 0] + w1 * uv[i, 1, 0] + w2 * uv[i, 2, 0]
            v = w0 * uv[i, 0, 1] + w1 * uv[i, 1, 1] + w2 * uv[i, 2, 1]
            tx = np.clip((u * tw).astype(int), 0, tw - 1)
            ty = np.clip((v * th).astype(int), 0, th - 1)
            c = tex[ty, tx]
            nn = n[i] if n[i, 2] >= 0 else -n[i]  # two-sided
            shade = 1.0
            if lit:
                shade = 0.55 + 0.45 * max(float(nn @ light), 0.0)
            rim = (1 - abs(float(nn[2]))) ** 4 * 0.2  # faint edge light
            c = np.clip(c * shade + rim * 255, 0, 255)
            zb[ok] = z[ok]
            col[miny:maxy + 1, minx:maxx + 1][ok] = c[ok]
            alpha[miny:maxy + 1, minx:maxx + 1][ok] = 1
    img = np.dstack([col * alpha[..., None], alpha * 255]).astype(np.float32)
    # premultiplied box downsample
    img = img.reshape(size, ss, size, ss, 4).mean((1, 3))
    a = img[..., 3:4]
    rgb = np.where(a > 0, img[..., :3] * 255 / np.maximum(a, 1e-6), 0)
    return Image.fromarray(np.dstack([rgb, a]).clip(0, 255).astype(np.uint8), 'RGBA')


def tight(im, pad_frac=0.04):
    # crop to the opaque bounding box, then centre on a square canvas
    bb = im.getchannel('A').point(lambda a: 255 if a > 8 else 0).getbbox()
    im = im.crop(bb)
    w, h = im.size
    side = int(max(w, h) * (1 + 2 * pad_frac))
    out = Image.new('RGBA', (side, side), (0, 0, 0, 0))
    out.paste(im, ((side - w) // 2, (side - h) // 2))
    return out


def main():
    ap = argparse.ArgumentParser()
    ap.add_argument('--yaw', type=float, default=50, help='camera azimuth from the nose, degrees')
    ap.add_argument('--pitch', type=float, default=12)
    ap.add_argument('--debug', help='also write the raw master render here')
    args = ap.parse_args()
    parts = assemble()
    R = view_matrix(args.yaw, args.pitch)
    master = tight(render(parts, 1024, R, ss=3))
    if args.debug:
        os.makedirs(args.debug, exist_ok=True)
        master.save(os.path.join(args.debug, 'master.png'))
    out = os.path.join(ROOT, 'web', 'favicon')
    os.makedirs(out, exist_ok=True)
    sized = lambda s: master.resize((s, s), Image.LANCZOS)
    sized(512).save(os.path.join(out, 'favicon-512.png'))
    sized(32).save(os.path.join(out, 'favicon-32.png'))
    apple = Image.new('RGBA', (180, 180), (0, 0, 0, 255))
    inner = master.resize((160, 160), Image.LANCZOS)
    apple.alpha_composite(inner, (10, 10))
    apple.convert('RGB').save(os.path.join(out, 'favicon-180.png'))
    ico = [sized(s) for s in (16, 32, 48)]
    ico[2].save(os.path.join(out, 'favicon.ico'), sizes=[(16, 16), (32, 32), (48, 48)], append_images=ico[:2])
    print('wrote', out)


if __name__ == '__main__':
    sys.exit(main())
