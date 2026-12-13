"""Deterministic, non-destructive outer-edge finishes, independent of card lettering.

Dimensions are project presets based on visual references, not Wizards production specs.
The original PNG and layout remain unchanged; use the same finished PNG for screen/export.
"""
import hashlib
import json
from pathlib import Path
import sys
import PIL
from PIL import Image, ImageDraw

def _frames():
    """Shared panel geometry; this module also runs as a standalone script outside the package."""
    if __package__:
        from . import frames
    else:
        sys.path.insert(0, str(Path(__file__).resolve().parent.parent))
        from cardforge import frames
    return frames


COLORS = {'black': '#000000', 'classic': '#000000', 'modern': '#000000', 'white': '#f3f0e6', 'silver': '#aeb4b9', 'gold': '#b99a48'}


def _edge_black(image, zone):
    """The scan's own near-black border colour beside the corners, so the fill is seamless; pure black otherwise."""
    w, h = image.size
    rgb, alpha = image.convert('RGB'), image.getchannel('A') if image.mode == 'RGBA' else None
    samples = []
    for x0, y0, x1, y1 in ((zone, 0, 2 * zone, 4), (w - 2 * zone, 0, w - zone, 4), (zone, h - 4, 2 * zone, h), (w - 2 * zone, h - 4, w - zone, h),
                           (0, zone, 4, 2 * zone), (w - 4, zone, w, 2 * zone), (0, h - 2 * zone, 4, h - zone), (w - 4, h - 2 * zone, w, h - zone)):
        for y in range(max(0, y0), min(h, y1)):
            for x in range(max(0, x0), min(w, x1)):
                if alpha is None or alpha.getpixel((x, y)) == 255:
                    samples.append(rgb.getpixel((x, y)))
    if not samples:
        return (0, 0, 0)
    channels = [sorted(channel)[len(channel) // 2] for channel in zip(*samples)]
    return tuple(channels) if max(channels) <= 40 else (0, 0, 0)


def square_corners(image):
    """Fill a real card scan's rounded die-cut corners with (its own edge) black so it prints as a square 90-degree corner.

    Scryfall PNGs have transparent corners: they are composited onto black, preserving the scan's own
    anti-aliased edge. Opaque scans (JPEG-derived or uploaded photos) have paper-coloured corners: pixels
    outside a standard corner arc that match the corner colour are blended to black, so dark card edges and
    any mismatch in the scan's actual radius are kept rather than leaving a light sliver.
    """
    w, h = image.size
    zone = max(2, round(w * .07))
    boxes = [(0, 0), (w - zone, 0), (0, h - zone), (w - zone, h - zone)]
    fill = _edge_black(image, zone)
    if image.mode == 'RGBA':
        result = image.copy()
        for x, y in boxes:
            box = (x, y, x + zone, y + zone)
            filled = Image.alpha_composite(Image.new('RGBA', (zone, zone), fill + (255,)), image.crop(box))
            result.paste(filled, box)
        return result
    result = image.convert('RGB')
    scale, radius = 4, w * .05
    arc = Image.new('L', (zone * scale, zone * scale), 255)
    ImageDraw.Draw(arc).pieslice((0, 0, 2 * radius * scale, 2 * radius * scale), 180, 270, fill=0)
    arc = arc.resize((zone, zone), Image.Resampling.LANCZOS)
    arc.paste(0, (round(radius), 0, zone, zone))
    arc.paste(0, (0, round(radius), zone, zone))
    for index, (x, y) in enumerate(boxes):
        box = (x, y, x + zone, y + zone)
        patch = result.crop(box)
        # Orient the top-left arc mask onto this corner.
        mask = arc
        if index in (1, 3):
            mask = mask.transpose(Image.Transpose.FLIP_LEFT_RIGHT)
        if index in (2, 3):
            mask = mask.transpose(Image.Transpose.FLIP_TOP_BOTTOM)
        corner = patch.getpixel((zone - 1 if index in (1, 3) else 0, zone - 1 if index in (2, 3) else 0))
        if sum(corner) / 3 < 48:
            continue
        similar = Image.new('L', (zone, zone), 0)
        pixels, out = patch.load(), similar.load()
        for py in range(zone):
            for px in range(zone):
                distance = max(abs(a - b) for a, b in zip(pixels[px, py], corner))
                out[px, py] = 255 if distance <= 40 else 0 if distance >= 96 else round(255 * (96 - distance) / 56)
        weight = Image.composite(similar, Image.new('L', (zone, zone), 0), mask)
        result.paste(Image.composite(Image.new('RGB', (zone, zone), fill), patch, weight), box)
    return result


def finish(image, settings, report=None, card=None, official=False):
    report, card = report or {}, card or {}
    style = settings.get('style', 'black')
    width_mm = float(settings.get('width_mm', 1.2))
    if official:
        if settings.get('corners') == 'square':
            return square_corners(image), {'style': 'none', 'width_mm': 0, 'official_scan': True, 'corners': 'square', 'taper_applied': False}
        return image.copy(), {'style': 'none', 'width_mm': 0, 'official_scan': True, 'taper_applied': False}
    if style == 'none' or width_mm == 0:
        return image.copy(), {'style': 'none', 'width_mm': 0, 'official_scan': official, 'taper_applied': False}
    if style not in COLORS or not 0 < width_mm <= 2.2:
        raise ValueError('Invalid outer border')
    w, h = image.size
    scale = 3
    width = max(1, round(width_mm * w / 63.5))
    mask = Image.new('L', (w * scale, h * scale), 255)
    draw = ImageDraw.Draw(mask)
    draw.rounded_rectangle((width * scale, width * scale, (w - width) * scale - 1, (h - width) * scale - 1), radius=round(w * .018 * scale), fill=0)
    # Modern frame bottoms flare into a black lower area; keep the text/stats intact.
    if style == 'modern' and not official:
        start, end = .85 * h, h - .052 * h
        extra = min(w * .024, max(0, w * .063 - width))
        for side in (False, True):
            points = [(0, start), (width, start)]
            for i in range(41):
                t = i / 40
                points.append((width + extra * t * t * (3 - 2 * t), start + (end - start) * t))
            points.extend([(width + extra, h), (0, h)])
            if side:
                points = [(w - x, y) for x, y in points]
            draw.polygon([(round(x * scale), round(y * scale)) for x, y in points], fill=255)
        draw.rectangle((0, round(end * scale), w * scale, h * scale), fill=255)
    # Recesses for the actual statistics/loyalty panel, including editor positions.
    box = (report.get('geometry') or {}).get('stats')
    if not box and card.get('power') is not None:
        box = _frames().STATS_BOX
    if card.get('loyalty') is not None:
        shift = _frames().LOYALTY_SHIFT
        box = (1215, 1904+shift, 1445, 2020+shift)
    if box:
        x1, y1, x2, y2 = box
        box = (round((x1 - 6) / 1500 * w * scale), round((y1 - 6) / 2100 * h * scale), round((x2 + 6) / 1500 * w * scale), round((y2 + 6) / 2100 * h * scale))
        # Keep a nonempty straight segment: Pillow 9.x can reverse its internal
        # rectangle when an odd-height capsule uses exactly half-height radii.
        radius = max(0, min(box[2] - box[0], box[3] - box[1]) // 2 - 1)
        draw.rounded_rectangle(box, radius=radius, fill=0)
    mask = mask.resize((w, h), Image.Resampling.LANCZOS)
    overlay = Image.new('RGBA', image.size, COLORS[style])
    overlay.putalpha(mask)
    result = Image.alpha_composite(image.convert('RGBA'), overlay)
    if image.mode != 'RGBA':
        result = result.convert('RGB')
    return result, {'style': style, 'width_mm': width_mm, 'width_px': width, 'native_size': [w, h], 'source_preserved': True, 'pillow': PIL.__version__, 'official_scan': official, 'taper_applied': style == 'modern' and not official}


def main():
    request = json.loads(Path(sys.argv[1]).read_text(encoding='utf-8'))
    source, destination = Path(request['source']), Path(request['destination'])
    with Image.open(source) as original:
        original.load()
        alpha = original.mode in ('RGBA', 'LA', 'PA') or 'transparency' in original.info
        prepared = original.convert('RGBA') if alpha else original.convert('RGB')
        if request.get('thumbnail'):prepared.thumbnail((420,588),Image.Resampling.LANCZOS)
        image, report = finish(prepared, request['settings'], request.get('report'), request.get('card'), request.get('official', False))
    temp = destination.with_suffix('.tmp.png')
    if destination.suffix=='.webp':
        image.save(temp,format='WEBP',quality=90,method=4)
    else:
        image.save(temp, format='PNG', compress_level=4, dpi=(round(image.width / 2.5), round(image.height / 3.5)))
    temp.replace(destination)
    report.update(source=str(source), source_sha256=hashlib.sha256(source.read_bytes()).hexdigest(), output_sha256=hashlib.sha256(destination.read_bytes()).hexdigest(), renderer_sha256=hashlib.sha256(Path(__file__).read_bytes()).hexdigest())
    destination.with_suffix('.report.json').write_text(json.dumps(report, indent=2) + '\n')


if __name__ == '__main__':
    main()
