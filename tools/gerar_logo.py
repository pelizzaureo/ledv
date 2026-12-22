#!/usr/bin/env python3
"""Gera as logos do LEDV (Longa Estrada da Vida) em SVG com o texto convertido em curvas.

Fontes (licença OFL): Anton e Montserrat (instância 800).
Saídas em ./out: svg + png de cada conceito, ícones do app e favicon.
"""
import math, os, subprocess
from fontTools.ttLib import TTFont
from fontTools.pens.svgPathPen import SVGPathPen
from fontTools.pens.transformPen import TransformPen
from fontTools.pens.boundsPen import BoundsPen
from fontTools.varLib import instancer

G = '/usr/share/fonts/truetype/google-fonts/ofl'
OUT = os.path.join(os.path.dirname(os.path.dirname(os.path.abspath(__file__))), 'assets', 'logo', 'gerado')
os.makedirs(OUT, exist_ok=True)

ANTON = TTFont(f'{G}/anton/Anton-Regular.ttf')
MONT = instancer.instantiateVariableFont(TTFont(f'{G}/montserrat/Montserrat[wght].ttf'), {'wght': 800})

# Paleta
ASFALTO = '#18212C'
ASFALTO2 = '#243142'
SERRA1 = '#2B3A4D'
SERRA2 = '#33465C'
FAIXA = '#F6B91A'
SOL = '#FF7A2F'
SOL2 = '#FFA351'
BRANCO = '#F7F4EC'


class Txt:
    def __init__(self, font):
        self.f = font
        self.cmap = font.getBestCmap()
        self.gs = font.getGlyphSet()
        self.upm = font['head'].unitsPerEm
        self.hmtx = font['hmtx']

    def glyph(self, ch):
        return self.cmap.get(ord(ch)) or self.cmap.get(ord('?'))

    def advance(self, ch, size, track=0):
        return self.hmtx[self.glyph(ch)][0] * size / self.upm + track

    def width(self, text, size, track=0):
        return sum(self.advance(c, size, track) for c in text) - track

    def glyph_path(self, ch, size, transform):
        """transform = (a,b,c,d,e,f) aplicado às coordenadas em unidades de fonte já escaladas."""
        s = size / self.upm
        a, b, c, d, e, f = transform
        # y da fonte cresce para cima: inverte
        t = (a * s, b * s, -c * s, -d * s, e, f)
        pen = SVGPathPen(self.gs)
        self.gs[self.glyph(ch)].draw(TransformPen(pen, t))
        return pen.getCommands()

    def cap_height(self, size):
        bp = BoundsPen(self.gs)
        self.gs[self.glyph('H')].draw(bp)
        return bp.bounds[3] * size / self.upm

    def line(self, text, size, x, y, anchor='start', track=0):
        """Texto em linha reta; y = linha de base."""
        w = self.width(text, size, track)
        x0 = x - w / 2 if anchor == 'middle' else x - w if anchor == 'end' else x
        out, cx = [], x0
        for ch in text:
            if ch != ' ':
                out.append(self.glyph_path(ch, size, (1, 0, 0, 1, cx, y)))
            cx += self.advance(ch, size, track)
        return ' '.join(out)

    def arc(self, text, size, cx, cy, r, center_deg, track=0, inside=False):
        """Texto em arco. center_deg: 90 = topo. inside=False lê no sentido horário por fora (topo);
        inside=True lê anti-horário (base), com as letras de pé."""
        total = self.width(text, size, track)
        ang_total = total / r
        out = []
        if not inside:
            start = math.radians(center_deg) + ang_total / 2
            acc = 0
            for ch in text:
                adv = self.advance(ch, size, track)
                mid = start - (acc + adv / 2) / r
                if ch != ' ':
                    px, py = cx + r * math.cos(mid), cy - r * math.sin(mid)
                    rot = math.pi / 2 - mid
                    co, si = math.cos(rot), math.sin(rot)
                    hw = (adv - track) / 2
                    # glifo centrado no ponto, base no raio
                    e = px - co * hw
                    f = py - si * hw
                    out.append(self.glyph_path(ch, size, (co, si, -si, co, e, f)))
                acc += adv
        else:
            start = math.radians(center_deg) - ang_total / 2
            acc = 0
            for ch in text:
                adv = self.advance(ch, size, track)
                mid = start + (acc + adv / 2) / r
                if ch != ' ':
                    px, py = cx + r * math.cos(mid), cy - r * math.sin(mid)
                    rot = -math.pi / 2 - mid
                    co, si = math.cos(rot), math.sin(rot)
                    hw = (adv - track) / 2
                    capc = self.cap_height(size)
                    # base da letra fica para fora (raio maior): desloca pela altura de caixa alta
                    e = px - co * hw + (-si) * 0
                    f = py - si * hw
                    # ajuste: a linha de base fica no raio r + cap; para dentro do anel
                    e += math.cos(mid) * 0
                    out.append(self.glyph_path(ch, size, (co, si, -si, co, e, f)))
                acc += adv
        return ' '.join(out)


anton, mont = Txt(ANTON), Txt(MONT)


def shield_path(cx, top, w, h, inset=0):
    """Escudo original: topo reto com cantos arredondados, laterais retas e ponta suave embaixo."""
    x0, x1 = cx - w / 2 + inset, cx + w / 2 - inset
    y0, y1 = top + inset, top + h - inset * 1.25
    rr = 22 - inset * 0.6
    mid = y0 + (y1 - y0) * 0.52
    return (f'M{x0 + rr:.1f} {y0:.1f} H{x1 - rr:.1f} Q{x1:.1f} {y0:.1f} {x1:.1f} {y0 + rr:.1f} V{mid:.1f} '
            f'C{x1:.1f} {mid + (y1 - mid) * 0.62:.1f} {cx + (x1 - cx) * 0.5:.1f} {y1 - (y1 - mid) * 0.12:.1f} {cx:.1f} {y1:.1f} '
            f'C{cx - (cx - x0) * 0.5:.1f} {y1 - (y1 - mid) * 0.12:.1f} {x0:.1f} {mid + (y1 - mid) * 0.62:.1f} {x0:.1f} {mid:.1f} '
            f'V{y0 + rr:.1f} Q{x0:.1f} {y0:.1f} {x0 + rr:.1f} {y0:.1f} Z')


def road_scene(cx, horizon, bottom, half_bottom, sun_r, clip_id, mountains=True, dashes=6, road_half_top=5):
    """Cena: sol nascendo na linha do horizonte, serra ao fundo e estrada em perspectiva."""
    parts = []
    # sol
    parts.append(f'<circle cx="{cx}" cy="{horizon}" r="{sun_r}" fill="{SOL}"/>')
    parts.append(f'<circle cx="{cx}" cy="{horizon}" r="{sun_r * 0.72:.1f}" fill="{SOL2}"/>')
    if mountains:
        w = half_bottom * 2.6
        parts.append(f'<path d="M{cx - w:.1f} {horizon} L{cx - w * 0.66:.1f} {horizon - sun_r * 1.15:.1f} L{cx - w * 0.47:.1f} {horizon - sun_r * 0.62:.1f} '
                     f'L{cx - w * 0.3:.1f} {horizon - sun_r * 1.32:.1f} L{cx - w * 0.05:.1f} {horizon - sun_r * 0.18:.1f} L{cx:.1f} {horizon} Z" fill="{SERRA1}"/>')
        parts.append(f'<path d="M{cx + w:.1f} {horizon} L{cx + w * 0.62:.1f} {horizon - sun_r * 1.0:.1f} L{cx + w * 0.44:.1f} {horizon - sun_r * 1.45:.1f} '
                     f'L{cx + w * 0.24:.1f} {horizon - sun_r * 0.7:.1f} L{cx + w * 0.06:.1f} {horizon - sun_r * 0.22:.1f} L{cx:.1f} {horizon} Z" fill="{SERRA2}"/>')
    # chão
    parts.append(f'<rect x="{cx - 600}" y="{horizon}" width="1200" height="{bottom - horizon + 200}" fill="{ASFALTO}"/>')
    # estrada
    parts.append(f'<path d="M{cx - road_half_top} {horizon} L{cx + road_half_top} {horizon} L{cx + half_bottom} {bottom} L{cx - half_bottom} {bottom} Z" fill="{ASFALTO2}"/>')
    # bordas brancas
    for sgn in (-1, 1):
        parts.append(f'<path d="M{cx + sgn * road_half_top} {horizon} L{cx + sgn * half_bottom} {bottom}" stroke="{BRANCO}" stroke-width="{max(2, half_bottom * 0.045):.1f}" stroke-linecap="round" fill="none"/>')
    # faixa central tracejada em perspectiva
    H = bottom - horizon
    for i in range(dashes):
        t0 = (i + 0.15) / dashes
        t1 = (i + 0.62) / dashes
        # perspectiva: espaçamento cresce para baixo
        y0 = horizon + H * t0 ** 1.8
        y1 = horizon + H * t1 ** 1.8
        w0 = road_half_top * 0.5 + (half_bottom * 0.07) * t0 ** 1.8
        w1 = road_half_top * 0.5 + (half_bottom * 0.07) * t1 ** 1.8
        parts.append(f'<path d="M{cx - w0:.1f} {y0:.1f} L{cx + w0:.1f} {y0:.1f} L{cx + w1:.1f} {y1:.1f} L{cx - w1:.1f} {y1:.1f} Z" fill="{FAIXA}"/>')
    return '\n'.join(parts)


def svg(w, h, body, bg=None):
    bgr = f'<rect width="{w}" height="{h}" fill="{bg}"/>' if bg else ''
    return f'<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 {w} {h}" width="{w}" height="{h}">{bgr}{body}</svg>'


def save(name, content, png_w=None):
    p = os.path.join(OUT, name + '.svg')
    with open(p, 'w') as f:
        f.write(content)
    if png_w:
        subprocess.run(['rsvg-convert', '-w', str(png_w), '-o', os.path.join(OUT, name + '.png'), p], check=True)
    return p


# ------------------------------------------------------------------ Conceito A: escudo da estrada
def shield_mark(cx=256, top=24, w=420, h=464, with_text=True, rim=None):
    outer = shield_path(cx, top, w, h)
    inner = shield_path(cx, top, w, h, inset=14)
    clip = shield_path(cx, top, w, h, inset=22)
    horizon = top + h * 0.56
    scene = road_scene(cx, horizon, top + h, w * 0.33, w * 0.17, 'c', mountains=True, dashes=6, road_half_top=4)
    body = [f'<defs><clipPath id="clipA"><path d="{clip}"/></clipPath></defs>',
            f'<path d="{outer}" fill="{rim or ASFALTO}"/>',
            f'<g clip-path="url(#clipA)"><rect x="0" y="0" width="512" height="512" fill="{ASFALTO}"/>{scene}</g>',
            f'<path d="{inner}" fill="none" stroke="{BRANCO}" stroke-width="7"/>' if not rim else '']
    if with_text:
        size = h * 0.235
        base = top + h * 0.34
        body.append(f'<path d="{anton.line("LEDV", size, cx, base, "middle", track=size * 0.04)}" fill="{BRANCO}"/>')
    return '\n'.join(body)


def concept_a():
    save('A-escudo', svg(512, 512, shield_mark()), 1024)
    # versão horizontal com o nome por extenso
    H = 512
    mark = f'<g transform="translate(16 0)">{shield_mark()}</g>'
    x = 520
    W = int(x + max(mont.width('LONGA ESTRADA', 108, 2), mont.width('DA VIDA', 108, 2) + 36 + 4 * 74) + 48)
    l1 = mont.line('LONGA ESTRADA', 108, x, 228, track=2)
    l2 = mont.line('DA VIDA', 108, x, 352, track=2)
    w2 = mont.width('DA VIDA', 108, 2)
    dash = ''.join(f'<rect x="{x + w2 + 36 + i * 74}" y="300" width="46" height="14" rx="3" fill="{FAIXA}"/>' for i in range(4))
    body = mark + f'<path d="{l1}" fill="{ASFALTO}"/><path d="{l2}" fill="{ASFALTO}"/>' + dash
    save('A-escudo-horizontal', svg(W, H, body), W)
    body_dark = mark + f'<path d="{l1}" fill="{BRANCO}"/><path d="{l2}" fill="{BRANCO}"/>' + dash
    save('A-escudo-horizontal-escuro', svg(W, H, body_dark, bg='#0E141B'), W)


# ------------------------------------------------------------------ Conceito B: emblema redondo (estilo patch de estrada)
def concept_b():
    S, cx, cy = 512, 256, 256
    R = 244
    body = [f'<circle cx="{cx}" cy="{cy}" r="{R}" fill="{ASFALTO}"/>',
            f'<circle cx="{cx}" cy="{cy}" r="{R - 10}" fill="none" stroke="{FAIXA}" stroke-width="5"/>',
            f'<circle cx="{cx}" cy="{cy}" r="{R - 72}" fill="none" stroke="{FAIXA}" stroke-width="5"/>']
    inner_r = R - 80
    horizon = cy + 18
    # estrada sinuosa: curva em S até o horizonte
    scene = [f'<circle cx="{cx + 22}" cy="{horizon}" r="62" fill="{SOL}"/>',
             f'<circle cx="{cx + 22}" cy="{horizon}" r="44" fill="{SOL2}"/>',
             f'<path d="M{cx - 200} {horizon} L{cx - 120} {horizon - 84} L{cx - 78} {horizon - 46} L{cx - 36} {horizon - 96} L{cx + 10} {horizon - 10} L{cx + 22} {horizon} Z" fill="{SERRA1}"/>',
             f'<path d="M{cx + 22} {horizon} L{cx + 36} {horizon - 12} L{cx + 92} {horizon - 70} L{cx + 126} {horizon - 50} L{cx + 160} {horizon - 104} L{cx + 210} {horizon} Z" fill="{SERRA2}"/>',
             f'<rect x="{cx - 300}" y="{horizon}" width="600" height="300" fill="{ASFALTO}"/>']
    # estrada em S (faixa larga) com tracejado amarelo
    scene.append(tapered_road((cx - 40, cy + inner_r + 50), (cx + 110, cy + 120), (cx - 120, horizon + 46), (cx + 22, horizon), 104, 4))
    body.append(f'<defs><clipPath id="clipB"><circle cx="{cx}" cy="{cy}" r="{inner_r}"/></clipPath></defs>')
    body.append(f'<g clip-path="url(#clipB)">{"".join(scene)}</g>')
    # textos em arco
    ring_mid = R - 41
    size = 30
    cap = mont.cap_height(size)
    top_txt = mont.arc('LONGA ESTRADA DA VIDA', size, cx, cy, ring_mid - cap / 2, 90, track=3.2)
    body.append(f'<path d="{top_txt}" fill="{BRANCO}"/>')
    # LEDV na base, de pé (arco interno lido da esquerda para a direita)
    bot = arc_bottom(anton, 'LEDV', 40, cx, cy, ring_mid + anton.cap_height(40) / 2, track=10)
    body.append(f'<path d="{bot}" fill="{FAIXA}"/>')
    # estrelinhas separadoras
    for ang in (205, 335):
        a = math.radians(ang)
        px, py = cx + ring_mid * math.cos(a), cy - ring_mid * math.sin(a)
        body.append(f'<circle cx="{px:.1f}" cy="{py:.1f}" r="6" fill="{FAIXA}"/>')
    save('B-emblema', svg(S, S, '\n'.join(body)), 1024)


def tapered_road(P0, P1, P2, P3, w0, w1, n=120, dashes=9):
    """Estrada sinuosa em perspectiva: largura diminui até o horizonte; bordas brancas e faixa tracejada."""
    def bz(t):
        u = 1 - t
        return (u**3*P0[0] + 3*u*u*t*P1[0] + 3*u*t*t*P2[0] + t**3*P3[0],
                u**3*P0[1] + 3*u*u*t*P1[1] + 3*u*t*t*P2[1] + t**3*P3[1])
    def d(t):
        u = 1 - t
        return (3*u*u*(P1[0]-P0[0]) + 6*u*t*(P2[0]-P1[0]) + 3*t*t*(P3[0]-P2[0]),
                3*u*u*(P1[1]-P0[1]) + 6*u*t*(P2[1]-P1[1]) + 3*t*t*(P3[1]-P2[1]))
    def width(t):
        return w1 + (w0 - w1) * (1 - t) ** 1.6
    L, R = [], []
    for i in range(n + 1):
        t = i / n
        (x, y), (dx, dy) = bz(t), d(t)
        ln = math.hypot(dx, dy) or 1
        nx, ny = -dy / ln, dx / ln
        w = width(t) / 2
        L.append((x + nx * w, y + ny * w)); R.append((x - nx * w, y - ny * w))
    poly = 'M' + ' L'.join(f'{x:.1f} {y:.1f}' for x, y in L + R[::-1]) + ' Z'
    out = [f'<path d="{poly}" fill="{ASFALTO2}"/>']
    for side in (L, R):
        out.append('<path d="M' + ' L'.join(f'{x:.1f} {y:.1f}' for x, y in side) + f'" fill="none" stroke="{BRANCO}" stroke-width="4" stroke-linejoin="round"/>')
    # tracejado: traços mais curtos perto do horizonte
    for k in range(dashes):
        a = (k + 0.1) / dashes; b = (k + 0.55) / dashes
        ta, tb = 1 - (1 - a) ** 0.55, 1 - (1 - b) ** 0.55
        pts_l, pts_r = [], []
        for j in range(9):
            t = ta + (tb - ta) * j / 8
            (x, y), (dx, dy) = bz(t), d(t)
            ln = math.hypot(dx, dy) or 1
            nx, ny = -dy / ln, dx / ln
            w = max(0.8, width(t) * 0.045)
            pts_l.append((x + nx * w, y + ny * w)); pts_r.append((x - nx * w, y - ny * w))
        out.append('<path d="M' + ' L'.join(f'{x:.1f} {y:.1f}' for x, y in pts_l + pts_r[::-1]) + f' Z" fill="{FAIXA}"/>')
    return ''.join(out)


def arc_bottom(t, text, size, cx, cy, r, track=0):
    """Texto na base do círculo, lido da esquerda para a direita, letras de pé (topo voltado ao centro)."""
    total = t.width(text, size, track)
    ang_total = total / r
    start = math.radians(270) - ang_total / 2  # começa à esquerda da base
    out, acc = [], 0
    for ch in text:
        adv = t.advance(ch, size, track)
        mid = start + (acc + adv / 2) / r
        px, py = cx + r * math.cos(mid), cy - r * math.sin(mid)
        rot = -(mid - math.radians(270))  # rotação no sentido de leitura
        co, si = math.cos(rot), math.sin(rot)
        hw = (adv - track) / 2
        e, f = px - co * hw, py - si * hw
        if ch != ' ':
            out.append(t.glyph_path(ch, size, (co, si, -si, co, e, f)))
        acc += adv
    return ' '.join(out)


# ------------------------------------------------------------------ Conceito C: marco de quilômetro "km ∞"
def concept_c():
    S = 512
    cx = 256
    body = [f'<rect x="96" y="28" width="320" height="456" rx="40" fill="{FAIXA}"/>',
            f'<rect x="114" y="46" width="284" height="420" rx="28" fill="none" stroke="{ASFALTO}" stroke-width="8"/>']
    body.append(f'<path d="{anton.line("LEDV", 112, cx, 178, "middle", track=4)}" fill="{ASFALTO}"/>')
    body.append(f'<rect x="146" y="206" width="220" height="10" rx="5" fill="{ASFALTO}"/>')
    body.append(f'<path d="{mont.line("KM", 64, cx, 300, "middle", track=6)}" fill="{ASFALTO}"/>')
    # infinito desenhado (curva) para não depender de glifo
    body.append(f'<path d="M{cx} 390 C{cx + 34} 352 {cx + 96} 352 {cx + 96} 390 C{cx + 96} 428 {cx + 34} 428 {cx} 390 '
                f'C{cx - 34} 352 {cx - 96} 352 {cx - 96} 390 C{cx - 96} 428 {cx - 34} 428 {cx} 390 Z" fill="none" stroke="{ASFALTO}" stroke-width="20" stroke-linejoin="round"/>')
    save('C-marco-km', svg(S, S, '\n'.join(body)), 1024)


# ------------------------------------------------------------------ Ícones do app (a partir do conceito A, sem texto para tamanhos pequenos)
def icons():
    # ícone quadrado (maskable): fundo asfalto + escudo com texto
    body = f'<rect width="512" height="512" fill="#0E141B"/><g transform="translate(256 256) scale(0.8) translate(-256 -256)">{shield_mark()}</g>'
    save('icon-512', svg(512, 512, body), 512)
    subprocess.run(['rsvg-convert', '-w', '192', '-o', os.path.join(OUT, 'icon-192.png'), os.path.join(OUT, 'icon-512.svg')], check=True)
    subprocess.run(['rsvg-convert', '-w', '180', '-o', os.path.join(OUT, 'apple-touch-icon.png'), os.path.join(OUT, 'icon-512.svg')], check=True)
    # favicon: escudo sem texto (legível em 16-32 px)
    fav = f'<g transform="translate(256 256) scale(1.04) translate(-256 -256)">{shield_mark(with_text=False, rim=FAIXA)}</g>'
    save('favicon', svg(512, 512, fav), 64)


if __name__ == '__main__':
    concept_a()
    concept_b()
    concept_c()
    icons()
    print('ok', sorted(os.listdir(OUT)))
