"""Generate Solid's UV-mapped cycle skins and arena materials. Run from repository root with Pillow."""
from math import sin, cos, pi, hypot, exp
from pathlib import Path
from PIL import Image, ImageDraw

vertices, faces, uv = [], [], []

def loft(rows, n, point, reverse=False, material=None):
    base = len(vertices)
    for j,row in enumerate(rows):
        for i in range(n):
            vertices.append(point(row, i*2*pi/n))
            if material:
                # Each surface has a padded region in the bottom half of the atlas.
                band = {'glass':0,'metal':1,'spine':2}[material]
                x,y,z = vertices[-1]
                u = j/(len(rows)-1)
                if material == 'spine':
                    u = (x*410+20)/1146
                uv.append((.025+.95*u, .5+(band+.5-.37*sin(i*2*pi/n))/6))
            if j:
                a = base+(j-1)*n+i
                b = base+(j-1)*n+(i+1)%n
                for tri in [(a,b,b+n),(a,b+n,a+n)]:
                    faces.append(tri[::-1] if reverse else tri)

def save(part):
    if uv and (len(uv) != len(vertices) or any(not 0 <= c <= 1 for pair in uv for c in pair)):
        raise ValueError(f'Invalid texture coordinates in {part}')
    for ext in ('mod','obj'):
        with Path('models/solid_'+part+'.'+ext).open('w',newline='\n') as out:
            for i,p in enumerate(vertices):
                out.write(('v %d '%i if ext=='mod' else 'v ')+'%.6f %.6f %.6f\n'%p)
            for i,(u,v) in enumerate(uv):
                out.write('t %d %.6f %.6f\n'%(i,u,v) if ext=='mod' else 'vt %.6f %.6f\n'%(u,1-v))
            for face in faces:
                if ext=='obj' and uv:
                    out.write('f '+' '.join(f'{k+1}/{k+1}' for k in face)+'\n')
                else:
                    out.write('f %d %d %d\n'%tuple(k+(ext=='obj') for k in face))
    uv.clear()
    vertices.clear()
    faces.clear()

# Side elevation coordinates. The axles are at 490 and 1429, y=540.
# Flat side panels meet a narrow crown over a bevel.
stations = [(470,352,656,89),(482,346,660,101),(525,327,660,115),
            (620,291,660,146),(720,260,660,137),(810,238,660,132),
            (900,224,660,132),(990,218,660,134),(1080,221,660,136),
            (1170,232,660,140),(1240,246,660,143),(1273,254,668,143),
            (1296,260,426,117),(1340,273,397,94),(1410,297,384,80),
            (1470,322,388,72),(1530,352,403,55),(1580,387,422,35),(1616,415,417,4)]
def panel(row,t):
    x,top,bottom,width=row
    # Superellipse keeps the flanks broad and rounds off the shoulders.
    def arc(a): return (1 if a>=0 else -1)*abs(a)**.55
    y=arc(cos(t))
    f=(1+arc(sin(t)))/2
    return (x-490)/410, y*width*.73*(1-.42*f**4)/410, (720-bottom+f*(bottom-top))/410

loft(stations,24,panel)
# Cap the vertical transom and the tip.
for start,sign in [(0,-1),(len(vertices)-24,1)]:
    center=len(vertices)
    vertices.append(tuple(sum(p[k] for p in vertices[start:start+24])/24 for k in range(3)))
    for i in range(24):
        faces.append((center,start+i,start+(i+sign)%24))
uv.extend((round((x*410+20)/1146,6), .01+.48*(502-z*410)/450) for x,y,z in vertices)
# Raised spine with a nearly flat top, following the full roof curvature.
def ridge(row,t):
    x,top,_,width=row
    return (x-490)/410,min(54,width)*cos(t)/410,(720-top+12*sin(t))/410
loft(stations,12,ridge,material="spine")

# Side pods taper back into the fairing at both ends.
for side in (-1,1):
    def pod(row,t):
        x,upper,lower,reach=row
        y=side*(75+reach*cos(t))
        return (x-490)/410,y/410,(720-(upper+lower)/2+(lower-upper)*sin(t)/2)/410
    loft([(1019,301,304,3),(1045,300,356,49),(1089,302,453,91),
          (1160,311,453,112),(1240,330,451,112),(1310,353,447,96),
          (1376,379,431,69),(1406,398,403,4)],16,pod,side<0,"glass")
    # Swept metal buttress above the rear hub.
    loft([(473,417,489,49),(498,430,490,62),(560,456,489,52),
          (611,477,482,29)],12,pod,side<0,"metal")
    loft([(845,548,617,39),(899,551,597,54),(1005,552,555,31)],12,pod,side<0,"metal")
    loft([(1087,533,556,30),(1125,517,598,46),(1200,485,637,58),
          (1262,458,664,69),(1272,458,665,28)],16,pod,side<0,"metal")
# Curved metal collar arching above the narrow back wheel.
def collar(x,t):
    return (x-490)/410, .161*cos(t), .797+.184*sin(t)
loft([470,489,532],16,collar,material="metal")
save('body')
for part in ['rear','front']:
    half=[(.002,1.08),(.16,1.03),(.24,.76),
          (.69,.72),(.743,.985),(.862,1),(.975,.87),(1,.51)]
    profile=[(d,-y) for d,y in half]+[(d,y) for d,y in reversed(half)]
    loft(profile,32,lambda p,t:(.44*p[0]*cos(t),(.114 if part=="rear" else .235)*p[1],.44*p[0]*sin(t)),True)
    save(part)

def paint(name,n,fn,mode='RGBA'):
    im=Image.new(mode,(n,n))
    im.putdata([fn((x+.5)/n,(y+.5)/n) for y in range(n) for x in range(n)])
    im.save('textures/solid_'+name+'.png')

def steel(t):
    v=int(56+152*max(0,t)**2)
    return v*3//4,min(255,v+20),min(255,v+55),255

def wheel(u,v):
    x,y=2*u-1,2*v-1
    d=hypot(x,y)
    if d<.234: return steel(max(0,1-4*hypot(x+.09,y+.09))*.84)
    if d<.70:
        if x<0 and abs(y+.27*x)<.042: return (164,173,184,255)
        return (5,6,12,255)
    if d<.75: return (9,8,13,105)
    return (14,12,19,int(56*(1-d)/.25))

def body(u,v):
    if v>=.5:
        band = int((v-.5)*6)
        t = (v-.5)*6-band
        s = (u-.025)/.95
        if band==0:
            # A silver sky above dark glass. Wrap the reflection around the dome.
            line = .45-.24*(s-.36)**2
            glow = exp(-((t-.29+.08*s)/.195)**2-((s-.35)/.64)**2)
            glow *= max(0,min(1,(line-t)*10))
            if abs(t-.78)<.008 and .14<s<.89: return (55,63,79,255)
            return (int(5+224*glow),int(7+234*glow),int(14+240*glow),255)
        if band==1:
            return steel(.26+.72*exp(-((t-.24)/.22)**2-((s-.08)/.6)**2))
        if .45<s<.884:
            highlight=int(34*exp(-((s-.70)/.18)**2))
            if .29<t<.311: return (129,144,164,255)
            return (6+highlight,7+highlight,11+highlight,255)
        return (6,9,15,int(94*max(0,t-.12)))
    x,y=470+u*1146,218+450*max(0,min(1,(v-.01)/.48))
    roof=next(a[1]+(b[1]-a[1])*(x-a[0])/(b[0]-a[0])
              for a,b in zip(stations,stations[1:]) if a[0]<=x<=b[0])
    gap=y-roof
    if x<489 and y<416: return steel(.35+.5*exp(-((y-341)/21)**2))
    if gap<16: return (25,15,8,36)
    if gap<32: return (255,230,172,42)
    if hypot(x-492,y-540)<40: return steel(max(0,1-hypot(x-476,y-522)/55))
    line=540-max(0,x-1087)*.46
    if x<724: line=342+(x-470)*.37
    elif x<820: line=min(611,540+1.15*(820-x))
    if y>line:
        if x<617 and 414+.39*(x-470)<y<500-.08*(x-470):
            return steel(max(0,1-(y-414)/60))
        if 846<x<1005 and 550<y<621-.44*(x-846): return (30,43,60,255)
        return steel(.32+.58*exp(-((y-538)/65)**2) if x>1087 else .43)
    return (5,9,13,int(min(77,12+.24*(gap-44))))

paint('cycle_body',1024,body)
paint('cycle_wheel',256,wheel)
def shadow(u,v):
    x=(v-.5)*3.44
    y=(u-.5)*1.14
    d=min(hypot(x-1.12,y)-.37,hypot(x+1.12,y)-.33,
          max(abs(y)-.32,abs(x)-1.1))
    return 0,0,0,int(196*max(0,min(1,.5-d/.045)))
paint('shadow',128,shadow)
# One mip chain per axis preserves the longitudinal lines at grazing angles.
navy = (19,33,53)
ice = (244,245,255)
paint('floor',256,lambda u,v:ice if min(u,v,1-u,1-v)<.016 else navy,'RGB')
for layer in ('a','b'):
    strip=Image.new('RGB',(1,256) if layer=='a' else (256,1))
    bg=navy if layer=='a' else (0,0,0)
    ink=ice if layer=='a' else tuple(a-b for a,b in zip(ice,navy))
    strip.putdata([ink if min(i,255-i)<4 else bg for i in range(256)])
    strip.save('textures/solid_floor_'+layer+'.png')
def trail(u,v):
    light=218+int(10*(1-v))
    if min(u,1-u)<.006: light+=20
    if v<.012: light=250
    return (light,light+1,min(255,light+5),255)
paint('dir_wall',256,trail)
# A 12:1 mural in world space. Outline strokes continue between bays.
rim=Image.new('RGB',(6144,512),(6,8,19))
d=ImageDraw.Draw(rim)
edge=(89,106,131)
purple=(76,15,101)
def path(points):
    d.line([(x+a,b) for a,b in points],edge,5,joint='curve')
for bay in range(6):
    x=bay*1024
    path([(0,10),(1024,10)])
    path([(0,502),(1024,502)])
    for a in (24,374):
        path([(a,10),(a,502)])
        path([(a+110,10),(a+110,502)])
        for b in ([139,371] if (bay+a)%3 else [100,210,404]):
            path([(a,b),(a+110,b)])
    if bay%2:
        path([(134,10),(374,295),(374,404),(134,119),(134,10)])
        path([(134,227),(374,502)])
        path([(134,361),(245,502)])
    else:
        path([(134,377),(374,95),(374,204),(134,486),(134,377)])
        path([(134,192),(374,192-130),(374,10)])
    # Individual signs use different silhouettes and counters.
    box=(x+539,34,x+983,478)
    if bay in (0,2,4):
        angle=(0,0,180,0,90,0)[bay]
        d.pieslice(box,angle,angle+(360 if bay==0 else 200),purple,edge,5)
        d.ellipse((x+634,129,x+888,383),(6,8,19),edge,5)
    else:
        symbol={1:[(530,248),(735,34),(970,34),(970,129),(778,129),(660,249),(783,383),(970,383),(970,478),(735,478)],
                3:[(540,34),(974,34),(974,129),(810,129),(810,478),(708,478),(708,129),(540,129)],
                5:[(548,34),(975,34),(975,140),(728,383),(973,383),(973,478),(541,478),(541,372),(784,129),(548,129)]}[bay]
        d.polygon([(x+a,b) for a,b in symbol],purple,edge,5)
# Leave a black plinth below the glyphs.
band=Image.new('RGB',rim.size,(4,5,11))
band.paste(rim.resize((6144,450),Image.Resampling.LANCZOS),(0,4))
band.resize((2048,256),Image.Resampling.LANCZOS).save('textures/solid_rim_wall.png')
