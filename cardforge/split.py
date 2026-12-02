"""Split cards (Scryfall layout `split`): two complete half-cards on one rotated physical face.

Composition happens in a landscape coordinate system (2100 x 1500, i.e. the portrait card turned clockwise
for reading). Each half is typeset by the normal renderer as an ordinary single face on its own 1500 x 2100
logical canvas, then reduced by HALF_SCALE and placed side by side over one shared illustration. When both
halves end with the identical Fuse line, it is set once in a Fuse bar spanning the bottom edge, as printed.
The landscape master is rotated 90 degrees counter-clockwise into the portrait print orientation, so the first
half sits at the bottom of the portrait card and the card is read by turning it clockwise.

The halves' Oracle text stays verbatim in the manifest; the report records the exact text set in each panel and
in the Fuse bar. Reduced body text must stay at or above the 36 px readability floor.
"""
import hashlib
import json
import math
import re

from PIL import Image, ImageChops, ImageDraw, ImageOps

LANDSCAPE = (2100, 1500)
HALF_SCALE = 0.66
HALF_SIZE = (round(1500*HALF_SCALE), round(2100*HALF_SCALE))  # 990 x 1386
# Each half is centred in its 1050 px column, so its bars sit 68 px from the outer edges.
HALF_ORIGINS = ((30, 0), (1080, 0))
# Spans the halves' title/type bars (58 and 1442 on the half canvas), one gap below their rules panels.
FUSE_BOX = (68, 1358, 2032, 1454)
READABILITY_FLOOR = 36
TEMPLATE = 'split-v1'
HALF_FIELDS = {'id', 'name', 'display_name', 'mana_cost', 'type_line', 'oracle_text', 'flavor_text', 'colors',
               'italic_phrases', 'profile'}
ROOT_FORBIDDEN = ('display_name', 'flavor_text', 'oracle_text', 'power', 'toughness', 'loyalty', 'faces', 'spell',
                  'face_label', 'italic_phrases', 'profile')


def _colors_from_cost(cost):
    return [c for c in 'WUBRG' if re.search(r'\{[^}]*'+c+r'[^}]*\}', cost or '')]


def fuse_line(card):
    """The shared Fuse line when both halves end with the same one, otherwise None."""
    endings = [half.get('oracle_text', '').rstrip('\n').split('\n')[-1] for half in card['halves']]
    return endings[0] if endings[0] == endings[1] and endings[0].startswith('Fuse') else None


def half_cards(card):
    """Each half as a complete normal face: its own name, cost, type, rules and cosmetics, plus the parent's
    rarity and frame set. The shared Fuse line moves to the Fuse bar."""
    fuse = fuse_line(card)
    style = card.get('frame_style')
    result = []
    for index, half in enumerate(card['halves']):
        face = dict(half)
        face.setdefault('id', f"{card['id']}-{'left' if index == 0 else 'right'}")
        face['layout'] = 'normal'
        face.setdefault('colors', _colors_from_cost(face.get('mana_cost', '')))
        face['rarity'] = card.get('rarity', 'rare')
        # Magic Set Editor sets fall back to the native frames, as for other dedicated layouts.
        if style and style.get('renderer') != 'mse':
            face['frame_style'] = style
        if fuse:
            lines = face['oracle_text'].rstrip('\n').split('\n')
            face['oracle_text'] = '\n'.join(lines[:-1]).rstrip('\n')
            face['italic_phrases'] = [p for p in face.get('italic_phrases', []) if p in face['oracle_text']]
            if not face['italic_phrases']:
                face.pop('italic_phrases')
        result.append(face)
    return result


def shared_type_top(faces):
    """Both halves' type bars sit on the line the fuller half needs, as on printed split cards."""
    from .geometry import apply
    from .render import text_plan
    tops = []
    for face in faces:
        plan = text_plan(face)
        apply(face, plan)
        tops.append(plan['type_top'])
    return min(tops)


def validate(card):
    from .render import LayoutError, validate as validate_face
    halves = card.get('halves')
    if not isinstance(halves, list) or len(halves) != 2 or not all(isinstance(h, dict) for h in halves):
        raise LayoutError('Split cards require exactly two halves')
    for key in ('id', 'name'):
        if not isinstance(card.get(key), str) or not card[key].strip():
            raise LayoutError('Split card requires id and name')
    if not re.fullmatch(r'[a-zA-Z0-9][a-zA-Z0-9_-]*', card['id']):
        raise LayoutError('id must contain only letters, numbers, underscores and hyphens')
    present = [key for key in ROOT_FORBIDDEN if key in card]
    if present:
        raise LayoutError(f'Split cards keep rules and cosmetics on each half, not the root: {present}')
    for half in halves:
        unknown = set(half) - HALF_FIELDS
        if unknown:
            raise LayoutError(f'Unsupported split-half fields {sorted(unknown)}; halves share the parent artwork, rarity and frame')
        if not isinstance(half.get('name'), str) or not half['name'].strip():
            raise LayoutError('Each split half requires its exact name')
    if card['name'] != ' // '.join(h['name'] for h in halves):
        raise LayoutError('Split card name must be the two half names joined by " // "')
    faces = half_cards(card)
    if faces[0]['id'] == faces[1]['id']:
        raise LayoutError('Split half IDs must differ')
    for face in faces:
        if 'Creature' in face['type_line'] or 'Planeswalker' in face['type_line']:
            raise LayoutError('Split halves with creature or planeswalker types need a different template')
        if not face['oracle_text'].strip():
            raise LayoutError('Each split half requires rules text')
        validate_face(face)
    from .render import COLORS
    if any(x not in COLORS for x in card.get('colors', [])):
        raise LayoutError('Invalid frame color')
    focus = card.get('art_focus', [0.5, 0.5])
    if len(focus) != 2 or any(not isinstance(v, (int, float)) or not 0 <= v <= 1 for v in focus):
        raise LayoutError('art_focus requires two numbers between 0 and 1')


def _erode(mask, distance):
    out = mask.copy()
    for dx, dy in ((distance, distance), (distance, -distance), (-distance, distance), (-distance, -distance)):
        shifted = Image.new('L', mask.size)
        shifted.paste(mask, (dx, dy))
        out = ImageChops.darker(out, shifted)
    return out


def _paint(tile, fill, mask, opacity=255):
    layer = Image.new('RGBA', tile.size, fill) if isinstance(fill, (str, tuple)) else fill.convert('RGBA')
    if opacity != 255:
        mask = mask.point(lambda value: round(value*opacity/255))
    layer.putalpha(mask)
    tile.alpha_composite(layer)


def _fuse_bar(faces, scale):
    """The Fuse bar in the frame set's bar shape and rails, its rim blending from one half's colour to the other's."""
    from .frames import CONFIG, bar_path
    from .template_sets import layout_style, style_bar
    from PIL import ImageColor
    styled = bool(faces[0].get('frame_style'))
    style = layout_style(faces[0]) if styled else {}
    palettes = faces[0]['frame_style']['palettes'] if styled else CONFIG['colors']

    def palette(face):
        colors = face.get('colors', [])
        return palettes[colors[0] if len(colors) == 1 else 'M' if colors else 'C']
    left, right = palette(faces[0]), palette(faces[1])
    points = style_bar(style, FUSE_BOX) if styled else bar_path(FUSE_BOX)
    k = 2*scale  # supersampled, like the frame library
    x0, y0 = math.floor(min(x for x, _ in points))-2, math.floor(min(y for _, y in points))-2
    x1, y1 = math.ceil(max(x for x, _ in points))+3, math.ceil(max(y for _, y in points))+3
    size = ((x1-x0)*k, (y1-y0)*k)
    mask = Image.new('L', size)
    ImageDraw.Draw(mask).polygon([((x-x0)*k, (y-y0)*k) for x, y in points], fill=255)
    tile = Image.new('RGBA', size)
    shadow = style.get('rail_shadow', '#080e0d' if not styled else left['shadow'])
    highlight = style.get('rail_highlight', left['highlight'])
    _paint(tile, shadow, mask)
    rail = _erode(mask, 3*k)
    if style.get('rail_color'):
        base = ImageColor.getrgb(style['rail_color'])
        if style.get('rail_finish', 'flat') != 'flat':
            light, dark = ImageColor.getrgb(highlight), ImageColor.getrgb(shadow)
            column = Image.new('RGB', (1, size[1]))
            for y in range(size[1]):
                t = y/max(1, size[1]-1)
                a, b, u = (light, base, t*2) if t < .5 else (base, dark, (t-.5)*2)
                column.putpixel((0, y), tuple(round(p+(q-p)*u) for p, q in zip(a, b)))
            _paint(tile, column.resize(size), rail)
        else:
            _paint(tile, style['rail_color'], rail)
    else:
        a, b = ImageColor.getrgb(left['rim']), ImageColor.getrgb(right['rim'])
        row = Image.new('RGB', (size[0], 1))
        row.putdata([tuple(round(p+(q-p)*x/max(1, size[0]-1)) for p, q in zip(a, b)) for x in range(size[0])])
        _paint(tile, row.resize(size), rail)
    _paint(tile, highlight, ImageChops.subtract(rail, ImageChops.offset(rail, 2*k, 2*k)), 240)
    if style.get('rail_color'):
        width = style.get('rail_width', 12)
        accent = ImageChops.subtract(_erode(mask, max(4, width-3)*k), _erode(mask, width*k))
        a, b = ImageColor.getrgb(left['rim']), ImageColor.getrgb(right['rim'])
        row = Image.new('RGB', (size[0], 1))
        row.putdata([tuple(round(p+(q-p)*x/max(1, size[0]-1)) for p, q in zip(a, b)) for x in range(size[0])])
        _paint(tile, row.resize(size), accent)
    inner = _erode(mask, style.get('rail_width', 12)*k)
    tile.paste((0, 0, 0, 0), (0, 0), inner)
    fill = style.get('panel_color', CONFIG['panel_fill'])
    _paint(tile, fill, inner, max(235, style.get('panel_alpha', CONFIG['panel_alpha'])))
    return tile.resize(((x1-x0)*scale, (y1-y0)*scale), Image.Resampling.LANCZOS), (x0, y0)


def _fuse_text(image, faces, text, preferred, alignment):
    """One centred line, Fuse in roman and its reminder in italic, capitals centred in the bar."""
    from .render import LayoutError, advance, font, symbol, tokens
    from .template_sets import text_color
    from .typography import cap_center, ink_bounds
    width = FUSE_BOX[2]-FUSE_BOX[0]-2*(faces[0].get('frame_style', {}).get('style', {}).get('rail_width', 12)+36)
    for size in range(max(preferred, READABILITY_FLOOR), READABILITY_FLOOR-1, -1):
        parts = list(tokens(text))
        total = sum(advance(t, role, size) for t, role in parts)
        if total <= width:
            break
    else:
        raise LayoutError('The Fuse line does not fit its bar at the 36px readability floor')
    ink = text_color(faces[0], 'type')
    d = ImageDraw.Draw(image)
    body = font('body', size)
    _, top, _, bottom = ink_bounds('H', body)
    baseline = round((FUSE_BOX[1]+FUSE_BOX[3])/2-(top+bottom)/2)
    x = (FUSE_BOX[0]+FUSE_BOX[2])/2-total/2
    start = x
    for token, role in parts:
        if token.startswith('{'):
            sz = round(size*.82)
            sy = round(cap_center(body, baseline)-(sz+1)/2)
            image.alpha_composite(symbol(token[1:-1], sz), (round(x), sy))
        elif not token.isspace():
            d.text((round(x), baseline), token, font=font(role, size), fill=ink, anchor='ls')
        x += advance(token, role, size)
    alignment['fuse'] = {'text': text, 'font_px': size, 'baseline': baseline, 'box': list(FUSE_BOX),
                         'ink_left': round(start), 'ink_right': round(x)}
    return size


def render(card, art_path=None, guides=False, frame_only=False, dpi=600):
    """Called by render._render inside the output-resolution context."""
    from .color import to_srgb
    from .render import FONTS, LayoutError, ROOT, VERSION, _render, digest, font
    from .resolution import SCALE, canvas, unwrap
    scale = SCALE.get()
    faces = half_cards(card)
    halves, reports = [], []
    line = shared_type_top(faces)
    for face in faces:
        half, report = _render(face, None, guides, frame_only=True, dpi=dpi, footer_shade=False, align_type_top=line)
        effective = report['body_font_px']/scale*HALF_SCALE
        if effective < READABILITY_FLOOR:
            raise LayoutError(f"{face['name']}: split-half rules would be {effective:.1f}px after the half-card reduction, "
                              f'below the {READABILITY_FLOOR}px readability floor. Remove optional flavour; never truncate Oracle text.')
        halves.append(half.resize((HALF_SIZE[0]*scale, HALF_SIZE[1]*scale), Image.Resampling.LANCZOS))
        reports.append(report)
    image = canvas('RGBA', LANDSCAPE)
    art_report = None
    if frame_only:
        pass
    elif art_path:
        with Image.open(art_path) as src:
            src = to_srgb(ImageOps.exif_transpose(src)).convert('RGB')
            if src.width < LANDSCAPE[0] or src.height < LANDSCAPE[1]:
                raise LayoutError(f'Split cards use one landscape illustration of at least {LANDSCAPE[0]}×{LANDSCAPE[1]} '
                                  f'(the card is rotated after composition); got {src.size}')
            prepared = ImageOps.fit(src, (LANDSCAPE[0]*scale, LANDSCAPE[1]*scale), Image.Resampling.LANCZOS,
                                    centering=tuple(card.get('art_focus', [.5, .5]))).convert('RGBA')
            unwrap(image).paste(prepared, (0, 0))
            art_report = {'source_pixels': list(src.size), 'sampled_pixels': [v*scale for v in LANDSCAPE],
                          'effective_ppi': round(min(src.width/(LANDSCAPE[0]/600), src.height/(LANDSCAPE[1]/600)), 1),
                          'enlarged': src.width < LANDSCAPE[0]*scale or src.height < LANDSCAPE[1]*scale}
    else:
        # Explicit layout proof. This is not generated art or a finished card.
        d = ImageDraw.Draw(image)
        for y in range(LANDSCAPE[1]):
            d.line((0, y, LANDSCAPE[0], y), fill=(28+int(30*y/LANDSCAPE[1]), 48+int(28*y/LANDSCAPE[1]), 61+int(16*y/LANDSCAPE[1])))
        for x in range(-LANDSCAPE[1], LANDSCAPE[0], 120):
            d.line((x, 0, x+LANDSCAPE[1], LANDSCAPE[1]), fill='#4b6266', width=2)
        for cx in (525, 1575):
            d.text((cx, 560), 'ARTWORK PLACEHOLDER', font=font('title', 50), anchor='mm', fill='#c0c7bd')
    fuse = fuse_line(card)
    # The same soft lower shade as single faces, along the long edge beneath the Fuse bar.
    shade = canvas('RGBA', LANDSCAPE)
    d = ImageDraw.Draw(shade)
    for y in range(1360, LANDSCAPE[1]):
        d.line((0, y, LANDSCAPE[0], y), fill=(0, 0, 0, int(190*(y-1360)/(LANDSCAPE[1]-1360))))
    image.alpha_composite(shade)
    for half, origin in zip(halves, HALF_ORIGINS):
        image.alpha_composite(half, origin)
    alignment = {}
    if fuse:
        tile, origin = _fuse_bar(faces, scale)
        image.alpha_composite(tile, origin)
        preferred = round(min(r['body_font_px']/scale for r in reports)*HALF_SCALE)
        _fuse_text(image, faces, fuse, preferred, alignment)
    if guides:
        d = ImageDraw.Draw(image)
        for x, y in HALF_ORIGINS:
            d.rectangle((x, y, x+HALF_SIZE[0], y+HALF_SIZE[1]), outline='#ff55d9', width=3)
        d.rectangle(FUSE_BOX, outline='#00dede', width=3)
    portrait = unwrap(image).rotate(90, expand=True)
    effective = [r['body_font_px']/scale*HALF_SCALE for r in reports]
    report = {
        'template': f'{VERSION}+{TEMPLATE}', 'id': card['id'], 'name': card['name'], 'layout': 'split',
        'frame_set': card.get('frame_style', {}).get('name', 'Bloomburrow inspired'),
        'orientation': 'portrait print; halves rotated 90° counter-clockwise (turn the card clockwise to read). '
                       'First half at the bottom.',
        'landscape_size': list(LANDSCAPE), 'half_scale': HALF_SCALE, 'half_origins': [list(o) for o in HALF_ORIGINS],
        'geometry': {'art': [0, 0, 1500, 2100]},
        'size': [1500*scale, 2100*scale], 'dpi': dpi, 'logical_size': [1500, 2100],
        'text_rendering': 'native-font-rasterization',
        'text_note': f'Half-cards are typeset natively on their own canvases and reduced {HALF_SCALE}× with Lanczos.',
        'body_font_px': min(effective)*scale, 'body_font_pt': min(effective)*72/600,
        'fuse': bool(fuse),
        'halves': [{'name': face['name'], 'display_name': face.get('display_name'), 'mana_cost': face.get('mana_cost', ''),
                    'type_line': face['type_line'], 'oracle_text': original.get('oracle_text', ''),
                    'panel_text': face['oracle_text'], 'flavor_text': face.get('flavor_text'),
                    'effective_body_font_px': value, 'frame_template': half_report['frame_template'],
                    'type_top': half_report['type_top'], 'alignment': half_report['alignment'],
                    'geometry': half_report['geometry']}
                   for face, original, value, half_report in zip(faces, card['halves'], effective, reports)],
        'alignment': alignment,
        'art_sha256': digest(art_path) if art_path else None,
        'input_sha256': hashlib.sha256(json.dumps(card, sort_keys=True, ensure_ascii=False).encode()).hexdigest(),
        'font_sha256': {k: digest(v) for k, v in FONTS.items()},
        'renderer_sha256': digest(ROOT/'cardforge/render.py'), 'split_renderer_sha256': digest(__file__),
        'status': 'frame-overlay' if frame_only else ('composed' if art_path else 'layout-proof'),
        'footer_text': False, 'color_space': 'sRGB',
        'review_required': ['Compare both halves and the Fuse line against the snapshot',
                            'Inspect the shared art crop and legibility at print size'],
    }
    if art_report:
        report['art_resolution'] = art_report
    return (portrait if frame_only else portrait.convert('RGB')), report
