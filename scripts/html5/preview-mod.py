"""Draw side and top views of the cycle meshes (.mod) to a PNG, flat-shaded.

Usage: python -I scripts/html5/preview-mod.py moviepack out.png
Places the wheels where the engine does: rear (0, 0, 0.73), front (1.84, 0, 0.43).
"""
import sys
from PIL import Image, ImageDraw


def load(path, off=(0, 0, 0)):
    v, f = {}, []
    for line in open(path):
        p = line.split()
        if not p:
            continue
        if p[0] == 'v':
            v[int(p[1])] = (float(p[2]) + off[0], float(p[3]) + off[1], float(p[4]) + off[2])
        elif p[0] == 'f':
            f.append((v[int(p[1])], v[int(p[2])], v[int(p[3])]))
    return f


def shade(t, light):
    (ax, ay, az), (bx, by, bz), (cx, cy, cz) = t
    ux, uy, uz = bx - ax, by - ay, bz - az
    wx, wy, wz = cx - ax, cy - ay, cz - az
    n = (uy * wz - uz * wy, uz * wx - ux * wz, ux * wy - uy * wx)
    l = sum(c * c for c in n) ** .5 or 1
    d = abs(sum(n[i] / l * light[i] for i in range(3)))
    return d


def view(tris, axes, depth, light, color, size=(700, 320), scale=165, origin=(190, 300), flipy=True):
    im = Image.new('RGB', size, (0, 0, 0))
    dr = ImageDraw.Draw(im)
    for t in sorted(tris, key=lambda t: sum(p[depth] for p in t)):
        pts = [(origin[0] + p[axes[0]] * scale, origin[1] - p[axes[1]] * scale if flipy else origin[1] + p[axes[1]] * scale) for p in t]
        k = 0.25 + 0.75 * shade(t, light)
        dr.polygon(pts, fill=tuple(int(c * k) for c in color), outline=(180, 230, 255))
    return im


d = sys.argv[1]
tris = load(d + '/body.mod') + load(d + '/rear.mod', (0, 0, .73)) + load(d + '/front.mod', (1.84, 0, .43))
side = view(tris, (0, 2), 1, (0.3, -0.8, 0.5), (255, 140, 40))
top = view(tris, (0, 1), 2, (0.3, 0.3, 0.9), (255, 140, 40), origin=(170, 160), flipy=False)
out = Image.new('RGB', (700, 660), (0, 0, 0))
out.paste(side, (0, 0)); out.paste(top, (0, 330))
ImageDraw.Draw(out).text((8, 6), 'Gridline 84 cycle: side', fill=(200, 230, 255))
ImageDraw.Draw(out).text((8, 336), 'top', fill=(200, 230, 255))
out.save(sys.argv[2])
print('wrote', sys.argv[2])
