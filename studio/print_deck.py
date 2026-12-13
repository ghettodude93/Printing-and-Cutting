"""Lossless, exact-size print PDFs with bounded parallel preparation and pages."""
import hashlib
import json
import os
import re
from pathlib import Path
import struct
import sys
import tempfile
import time
import zipfile
import zlib
from concurrent.futures import ProcessPoolExecutor

sys.path.insert(0, str(Path(__file__).resolve().parent.parent))
from cardforge.color import to_srgb, is_srgb
from PIL import Image, ImageOps
from reportlab import rl_config
from reportlab.pdfbase.pdfdoc import PDFImageXObject
from reportlab.pdfgen import canvas
from reportlab.lib.units import mm
from studio.print_artwork import BLACK_TARGET_MM, METHODS, TARGET_MM, artwork_regions, box, opaque_white_corners, prepare_artwork

rl_config.useA85 = 0
# Prepared files contain a small header followed by a PDF-ready lossless stream.
HEADER = struct.Struct('!8sIIBBBBBB')
MAGIC = b'CFPRINT3'
CACHE_VERSION = hashlib.sha256(Path(__file__).read_bytes() + Path(__file__).with_name('print_artwork.py').read_bytes()).hexdigest()


def archive_pages(filename):
    """Locate stored PDF members for direct, bounded HTTP file streaming."""
    pages = []
    with zipfile.ZipFile(filename) as archive, open(filename, 'rb') as stream:
        for info in archive.infolist():
            match = re.fullmatch(r'page-(\d+)(?:-(?:front|back|calibration))?\.pdf', info.filename)
            if not match or info.compress_type != zipfile.ZIP_STORED or info.flag_bits & 1:
                raise ValueError('Unsupported print archive member')
            stream.seek(info.header_offset)
            header = stream.read(30)
            if header[:4] != b'PK\x03\x04':
                raise ValueError('Invalid ZIP local header')
            name_length, extra_length = struct.unpack_from('<HH', header, 26)
            offset = info.header_offset + 30 + name_length + extra_length
            if info.file_size < 4 or offset + info.file_size > archive.start_dir:
                raise ValueError('Invalid PDF member bounds')
            stream.seek(offset)
            if stream.read(4) != b'%PDF':
                raise ValueError('Print archive member is not a PDF')
            pages.append(dict(number=int(match[1]), name=info.filename, offset=offset, size=info.file_size))
    return pages


def memory_available():
    available = 512 * 1024**2
    try:
        for line in Path('/proc/meminfo').read_text().splitlines():
            if line.startswith('MemAvailable:'):
                available = int(line.split()[1]) * 1024
        limit = Path('/sys/fs/cgroup/memory.max').read_text().strip()
        if limit != 'max':
            available = min(available, int(limit) - int(Path('/sys/fs/cgroup/memory.current').read_text()))
    except (OSError, ValueError):
        pass
    return max(64 * 1024**2, available)


def worker_count(tasks, bytes_per_task):
    limit = min(4, os.cpu_count() or 1)
    try:
        limit = max(1, min(limit, int(os.environ.get('CARDFORGE_PRINT_WORKERS', limit))))
    except ValueError:
        pass
    budget = min(3 * 1024**3, memory_available() * .4)
    return max(1, min(limit, tasks, int(budget / max(1, bytes_per_task))))


def parallel_map(function, tasks, workers):
    if workers == 1:
        yield from map(function, tasks)
    else:
        with ProcessPoolExecutor(max_workers=workers) as pool:
            yield from pool.map(function, tasks)


def resource_info(filename):
    with open(filename, 'rb') as stream:
        magic, width, height, native, method, r, g, b, corner_review = HEADER.unpack(stream.read(HEADER.size))
    if magic != MAGIC:
        raise ValueError('Invalid prepared print image')
    return dict(path=str(filename), width=width, height=height, native=bool(native),
                method=METHODS[method], corner_review=bool(corner_review), color=(r, g, b) if METHODS[method] == 'black' else None)


def prepare_image(task):
    source, p, cache = task
    stat = Path(source).stat()
    settings = {key: p[key] for key in ('quality', 'card_width', 'card_height', 'bleed')}
    if p.get('mode') == 'cut':
        settings['fit'] = 'print-cut-pad-v1'
    compensation = p.get('compensation')
    extended = compensation and compensation['method'] != 'off'
    corrected = compensation and (extended or compensation['enlarge'])
    bottom_extra = p.get('artwork_bottom_bleed_mm', 0) if extended else 0
    if bottom_extra:
        settings['artwork_bottom_bleed_mm'] = bottom_extra
    if corrected:
        settings.update(compensation=compensation, radius=p['radius'])
    key = hashlib.sha256(json.dumps([CACHE_VERSION, str(Path(source).resolve()), stat.st_size,
                                    stat.st_mtime_ns, settings], sort_keys=True).encode()).hexdigest()
    filename = Path(cache) / (key + '.flate')
    if filename.exists():
        return source, resource_info(filename), True
    with Image.open(source) as raw:
        method, color = None, None
        corner_review = False
        native = not corrected and p['quality'] == 'full' and not p['bleed'] and raw.mode == 'RGB' and is_srgb(raw)
        if native:
            image = raw.copy()
        else:
            if extended and ('A' in raw.getbands() or 'transparency' in raw.info):
                original = raw.convert('RGBA')
            else:
                original = raw
            original = original.copy() if is_srgb(original) else to_srgb(original)
            if original.mode == 'RGB' or extended and original.mode == 'RGBA':
                image = original
            else:
                original = original.convert('RGBA')
                image = Image.new('RGB', original.size, 'white')
                image.paste(original, mask=original.getchannel('A'))
            native_ppi = min(image.width / (p['card_width'] / 25.4), image.height / (p['card_height'] / 25.4))
            target = min(2400, native_ppi) if p['quality'] == 'full' else {'compact': 300, '600': 600, '1200': 1200}[p['quality']]
            width = round(p['card_width'] / 25.4 * target)
            height = round(p['card_height'] / 25.4 * target)
            bx = by = round((compensation.get('bleed_mm', TARGET_MM) if extended else p['bleed']) / 25.4 * target)
            if extended:
                corner_review = opaque_white_corners(original, p['radius'] * native_ppi / 25.4)
            if corrected:
                image, method, color = prepare_artwork(image, (width, height), bx, compensation, p['radius'], target,
                                                      round(bottom_extra / 25.4 * target))
            else:
                image = ImageOps.pad(image, (width, height), method=Image.Resampling.LANCZOS, color='white')
            if not corrected and (bx or by):
                extended = Image.new('RGB', (width + 2 * bx, height + 2 * by))
                extended.paste(image, (bx, by))
                if bx:
                    extended.paste(image.crop((0, 0, 1, height)).resize((bx, height)), (0, by))
                    extended.paste(image.crop((width - 1, 0, width, height)).resize((bx, height)), (bx + width, by))
                if by:
                    extended.paste(extended.crop((0, by, extended.width, by + 1)).resize((extended.width, by)), (0, 0))
                    extended.paste(extended.crop((0, by + height - 1, extended.width, by + height)).resize((extended.width, by)), (0, by + height))
                image = extended
        # Compress once, then reuse the stream in every PDF and later exports.
        compressed = zlib.compress(image.tobytes(), 3)
        with tempfile.NamedTemporaryFile(dir=cache, suffix='.tmp', delete=False) as out:
            temporary = Path(out.name)
            out.write(HEADER.pack(MAGIC, image.width, image.height, native, METHODS.index(method), *(color or (0, 0, 0)), corner_review))
            out.write(compressed)
        try:
            os.replace(temporary, filename)
        finally:
            temporary.unlink(missing_ok=True)
    return source, resource_info(filename), False


def new_pdf(filename, p, title):
    result = canvas.Canvas(str(filename), pagesize=(p['width'] * mm, p['height'] * mm), pageCompression=1)
    result.setTitle(title + ' — print sheets')
    result.setAuthor('Card Studio')
    return result


def draw_resource(pdf, resource, x, y, width, height):
    # Register the already compressed RGB stream, avoiding PNG encode/decode and
    # ReportLab recompression. Use one XObject per source within each document.
    name = Path(resource['path']).stem
    registered = pdf._doc.getXObjectName(name)
    if registered not in pdf._doc.idToObject:
        obj = PDFImageXObject(name)
        obj.width, obj.height = resource['width'], resource['height']
        obj.bitsPerComponent, obj.colorSpace = 8, 'DeviceRGB'
        obj._filters = ('FlateDecode',)
        with open(resource['path'], 'rb') as stream:
            stream.seek(HEADER.size)
            obj.streamContent = stream.read()
        pdf._doc.Reference(obj, registered)
        pdf._doc.addForm(name, obj)
    if resource['native']:
        scale = min(width / resource['width'], height / resource['height'])
        fitted_w, fitted_h = resource['width'] * scale, resource['height'] * scale
        x, y = x + (width - fitted_w) / 2, y + (height - fitted_h) / 2
        width, height = fitted_w, fitted_h
    pdf._currentPageHasImages = 1
    pdf.saveState()
    pdf.translate(x, y)
    pdf.scale(width, height)
    pdf.doForm(name)
    pdf.restoreState()


def draw_sheet(pdf, page, reverse, p, prepared):
    for index, entry in enumerate(page):
        source=entry.get('back_path') if reverse else entry['image_path']
        if not source:
            continue
        row, column = divmod(index, p['columns'])
        if reverse:
            horizontal=(p['height']>=p['width']) == (p.get('duplex_edge','long')=='long')
            if horizontal: column=p['columns']-1-column
            else: row=p['rows']-1-row
        x = p['offset_x'] + column * (p['card_width'] + 2 * p['bleed'] + p['gap'])
        y = p['height'] - p['offset_y'] - (row + 1) * (p['card_height'] + 2 * p['bleed']) - row * p['gap']
        draw_resource(pdf, prepared[source], x * mm, y * mm,
                      (p['card_width'] + 2 * p['bleed']) * mm,
                      (p['card_height'] + 2 * p['bleed']) * mm)
        if p['crop_marks']:
            left, bottom = x + p['bleed'], y + p['bleed']
            right, top = left + p['card_width'], bottom + p['card_height']
            # Keep ticks in the space between cells, outside any bleed.
            length = min(1.5, p['gap'] / 2)
            if length > 0:
                pdf.setLineWidth(.18)
                pdf.setStrokeColorRGB(.2, .2, .2)
                for xx in (left, right):
                    pdf.line(xx * mm, (y - length) * mm, xx * mm, (y - .1) * mm)
                    pdf.line(xx * mm, (y + p['card_height'] + 2 * p['bleed'] + .1) * mm,
                             xx * mm, (y + p['card_height'] + 2 * p['bleed'] + length) * mm)
                for yy in (bottom, top):
                    pdf.line((x - length) * mm, yy * mm, (x - .1) * mm, yy * mm)
                    pdf.line((x + p['card_width'] + 2 * p['bleed'] + .1) * mm, yy * mm,
                             (x + p['card_width'] + 2 * p['bleed'] + length) * mm, yy * mm)

    pdf.showPage()
def draw_calibration(pdf, p):
    pdf.setFont('Helvetica', 12)
    pdf.drawString(20 * mm, (p['height'] - 25) * mm, 'Print at Actual size / 100%. Disable Fit to page.')
    pdf.setLineWidth(.5)
    pdf.rect(20 * mm, 30 * mm, 100 * mm, 100 * mm)
    pdf.drawString(20 * mm, 24 * mm, 'This square should measure exactly 100 x 100 mm.')
    pdf.drawString(20 * mm, 15 * mm, f"Card trim: {p['card_width']} x {p['card_height']} mm")
    pdf.showPage()


def draw_cut_sheet(pdf, page, p, prepared):
    use_extension = p.get('compensation', {}).get('method', 'off') != 'off'
    regions = artwork_layout(page, p, prepared)[0] if use_extension else None
    target, black_target = extension_limits(p)
    for index, (card, entry) in enumerate(page):
        source = entry['image_path']
        if not source:
            continue
        trim, resource = card['trim'], prepared[source]
        b = card['bleed']
        pdf.saveState()
        if use_extension:
            clip = pdf.beginPath()
            for left, top, right, bottom in regions[index]:
                clip.rect(left * mm, (p['height'] - bottom) * mm, (right-left) * mm, (bottom-top) * mm)
            pdf.clipPath(clip, stroke=0, fill=0)
            if resource['color'] is not None:
                pdf.setFillColorRGB(*(value / 255 for value in resource['color']))
                left, top, right, bottom = extended_box(card, p, black_target)
                pdf.rect(left * mm, (p['height']-bottom) * mm,
                         (right-left) * mm, (bottom-top) * mm, stroke=0, fill=1)
                b = trim
            else:
                left, top, right, bottom = extended_box(card, p, target)
                b = dict(x=left, y=top, w=right-left, h=bottom-top)
        angle = card['rotation']
        rotated = angle in (90, 270)
        w, h = (b['h'], b['w']) if rotated else (b['w'], b['h'])
        pdf.translate((b['x'] + b['w'] / 2) * mm, (p['height'] - b['y'] - b['h'] / 2) * mm)
        pdf.rotate(-angle)
        draw_resource(pdf, resource, -w * mm / 2, -h * mm / 2, w * mm, h * mm)
        pdf.restoreState()
    pdf.setFillColorRGB(0, 0, 0)
    for mark in page.marks:
        pdf.rect(mark['x'] * mm, (p['height'] - mark['y'] - mark['h']) * mm,
                 mark['w'] * mm, mark['h'] * mm, stroke=0, fill=1)
    if p.get('sheet_label'):
        # The batch identifier stays on waste below the cutting and registration area.
        pdf.setFont('Helvetica', 8)
        pdf.drawString(35 * mm, (p['height'] - 271) * mm,
                       f"Sheet {page.number} of {len(p['sheets'])} | {p['sheet_label']}")
    pdf.showPage()


def extension_limits(p):
    limit = p.get('compensation', {}).get('bleed_mm')
    return (TARGET_MM, BLACK_TARGET_MM) if limit is None else (limit, limit)


def extended_box(card, p, bleed):
    left, top, right, bottom = box(card['trim'])
    extra = p.get('artwork_bottom_bleed_mm', 0)
    angle = card['rotation']
    return (left-bleed-(extra if angle == 90 else 0),
            top-bleed-(extra if angle == 180 else 0),
            right+bleed+(extra if angle == 270 else 0),
            bottom+bleed+(extra if angle == 0 else 0))


def artwork_layout(page, p, prepared):
    colors = [prepared.get(entry['image_path'], {}).get('color') for _, entry in page]
    target, black_target = extension_limits(p)
    extensions = [extended_box(card, p, black_target if color is not None else target)
                  for (card, _), color in zip(page, colors)]
    return artwork_regions([box(card['trim']) for card, _ in page], colors, box(p['printable']),
                           list(map(box, p['exclusions'])) if page.side == 'first' else [],
                           extensions=extensions)


def artwork_report(page, p, prepared):
    methods = [prepared[entry['image_path']]['method'] for _, entry in page]
    if p['compensation']['method'] == 'off':
        return {'warnings': ['Using the original 0.5 mm bleed. Outward cutting errors may leave white edges.']}
    _, conflicts, limited = artwork_layout(page, p, prepared)
    count = methods.count('black')
    target, black_target = extension_limits(p)
    warnings = [f'{count} of {len(methods)} cards use up to {black_target:g} mm of matching dark border fill.'
                if count else f'Up to {target:g} mm of artwork extension.']
    if 0 < count < len(methods):
        warnings.append(f'Other cards use up to {target:g} mm of edge extension.')
    if conflicts:
        pairs = ', '.join(f'{a}/{b} ({coverage:g} mm each)' for (a, b), coverage in sorted(conflicts.items()))
        warnings.append('Competing artwork splits the available gaps between slots: ' + pairs + '.')
        warnings.append('White slivers or neighboring color can still show if the cut exceeds its share of the gap.')
    if limited:
        warnings.append('Print limits, registration clearances or neighboring trims clip extension at slots ' +
                        ', '.join(map(str, sorted(limited))) + '.')
    review = [i for i, (_, entry) in enumerate(page, 1) if prepared[entry['image_path']]['corner_review']]
    return {'methods': methods, 'black_extension_mm': black_target if count else None,
            'corner_review': review, 'warnings': warnings}


class CutPage(list):
    def __init__(self, layout, entries):
        super().__init__()
        self.marks = layout['marks']
        self.proof = layout.get('proof')
        self.side = layout['side']
        self.number = layout['number']
        for card in layout['cards']:
            entry = entries[card['entry']]
            path = entry.get('back_path') if card['face'] == 'back' and layout['source_back'] else entry.get('image_path')
            self.append((card, {'image_path': path if card['available'] else None}))


def page_sources(page, reverse, p):
    if p.get('mode') == 'cut':
        return (entry['image_path'] for _, entry in page)
    return (entry.get('back_path') if reverse else entry['image_path'] for entry in page)


def draw_page(pdf, page, reverse, p, prepared):
    if page is None:
        draw_calibration(pdf, p)
    elif p.get('mode') == 'cut' and page.proof:
        draw_cut_proof(pdf, page, p)
    elif p.get('diagnostic'):
        draw_diagnostic_sheet(pdf, page, p)
    elif p.get('mode') == 'cut':
        draw_cut_sheet(pdf, page, p, prepared)
    else:
        draw_sheet(pdf, page, reverse, p, prepared)


def draw_cut_proof(pdf, page, p):
    x = p['printable']['x'] + 4
    y = p['height'] - p['printable']['y'] - 8
    pdf.setFont('Helvetica', 10)
    pdf.setLineWidth(.5)
    if page.side == 'scale':
        r = page.proof['box']
        pdf.drawString(x * mm, y * mm, 'Printer scale proof | Actual size / 100%')
        pdf.drawString(x * mm, (y - 6) * mm, 'Measure the 100 x 100 mm box in both directions.')
        pdf.rect(r['x'] * mm, (p['height'] - r['y'] - r['h']) * mm, r['w'] * mm, r['h'] * mm)
    else:
        side = 'First side' if page.side == 'alignment-first' else 'Reverse side'
        pdf.drawString(x * mm, y * mm, f'Duplex alignment proof | {side} | {p["duplex_edge"]}-edge flip')
        pdf.drawString(x * mm, (y - 6) * mm, 'Compare both sides through light and measure the target displacement.')
        for r in page.proof['crosses']:
            left, right = r['x'] * mm, (r['x'] + r['w']) * mm
            top, bottom = (p['height'] - r['y']) * mm, (p['height'] - r['y'] - r['h']) * mm
            mid_x, mid_y = (left + right) / 2, (top + bottom) / 2
            pdf.line(left, mid_y, right, mid_y)
            pdf.line(mid_x, bottom, mid_x, top)
    pdf.showPage()


def draw_diagnostic_sheet(pdf, page, p):
    height = p['height']
    for mark in page.marks:
        pdf.rect(mark['x'] * mm, (height - mark['y'] - mark['h']) * mm,
                 mark['w'] * mm, mark['h'] * mm, stroke=0, fill=1)
    pdf.setLineWidth(.35)
    pdf.setFont('Helvetica', 8)
    if p['diagnostic'] != 'registration':
        for i, (card, _) in enumerate(page, 1):
            r = card['trim']
            x, y = r['x'] * mm, (height - r['y'] - r['h']) * mm
            w, h = r['w'] * mm, r['h'] * mm
            pdf.roundRect(x, y, w, h, p['radius'] * mm, fill=0)
            cx, cy = x + w / 2, y + h / 2
            pdf.line(cx - 4 * mm, cy, cx + 4 * mm, cy)
            pdf.line(cx, cy - 4 * mm, cx, cy + 4 * mm)
            pdf.drawString(x + 4 * mm, cy + 6 * mm, str(i))
    # Keep the leading scan strip free of all ink except the two registration marks.
    if p['diagnostic'] != 'popout-wide-sheet':
        pdf.drawCentredString(p['width'] * mm / 2, (height - p['printable']['y'] - 5) * mm,
                             'Card Studio calibration | 100% size')
    pdf.showPage()


def render_page(task):
    number, page, reverse, p, prepared, title, filename = task
    pdf = new_pdf(filename, p, title)
    draw_page(pdf, page, reverse, p, prepared)
    pdf.save()
    return filename


def export_pdf(request, destination):
    started = time.monotonic()
    p = {**request['plan'], 'sheet_label': request.get('sheet_label')}
    split = p.get('packaging') == 'per_page'
    selected = p.get('selected_pages')
    selected_set = None if selected is None else set(selected)
    if p.get('mode') == 'cut':
        if p.get('schema') != 1:
            raise ValueError('Unsupported Print & Cut geometry version')
        pages = [(spec['number'], CutPage(
                    {**spec, 'source_back': p['face_mode'] != 'backs'}, request['entries']),
                  spec['side'] == 'reverse') for spec in p['pages']
                 if selected_set is None or spec['number'] in selected_set]
        total = len(p['pages'])
    else:
        copies = [entry for entry in request['entries'] for _ in range(entry['quantity'])]
        if p.get('face_mode') == 'separate':
            # Each copy's two faces occupy consecutive, ordinary card-sized cells.
            copies = [face for entry in copies for face in
                      ([entry, {**entry, 'image_path': entry['back_path'], 'back_path': None}]
                       if entry.get('back_path') else [entry])]
        sheets = []
        for start in range(0, len(copies), p['per_page']):
            page = copies[start:start + p['per_page']]
            sheets.append((page, False))
            if p.get('face_mode') == 'duplex':
                sheets.append((page, True))
        pages = [(number, page, reverse) for number, (page, reverse) in enumerate(sheets, 1)
                 if selected_set is None or number in selected_set]
        if p['calibration'] and (selected_set is None or len(sheets) + 1 in selected_set):
            pages.append((len(sheets) + 1, None, False))
        total = len(sheets) + int(p['calibration'])
    sources = list(dict.fromkeys(source for _, page, reverse in pages if page is not None
                                 for source in page_sources(page, reverse, p) if source))
    pixels = []
    for source in sources:
        with Image.open(source) as image:
            pixels.append(image.width * image.height)
    output_pixels = 0 if p['quality'] == 'full' else (p['card_width'] + 2*p['bleed']) * (p['card_height'] + 2*p['bleed']) / 25.4**2 * {'compact':300,'600':600,'1200':1200}[p['quality']]**2
    workers = worker_count(len(sources), max(max(pixels, default=1), output_pixels) * 24)
    cache = Path(destination).parent / 'print-cache'
    cache.mkdir(parents=True, exist_ok=True)
    prepared, hits = {}, 0
    for source, resource, hit in parallel_map(prepare_image, [(source, p, str(cache)) for source in sources], workers):
        prepared[source] = resource
        hits += hit
    prepared_at = time.monotonic()
    page_workers = 1
    with tempfile.TemporaryDirectory(prefix='card-studio-print-') as temp:
        if split:
            # Budget PDF buffers using actual compressed resource sizes, rather
            # than assuming that high-resolution art is cheap to hold in memory.
            largest = max((sum(Path(prepared[source]['path']).stat().st_size for source in
                               set(page_sources(page, reverse, p)) if source)
                           for _, page, reverse in pages if page is not None), default=1)
            page_workers = worker_count(len(pages), largest * 5)
            digits = max(3, len(str(total)))
            tasks = []
            for number, page, reverse in pages:
                proof = page is None or p.get('mode') == 'cut' and page.proof
                suffix = '-calibration' if proof else ''
                if not proof and p.get('face_mode') == 'duplex':
                    suffix = '-back' if reverse else '-front'
                filename = str(Path(temp) / f'page-{number:0{digits}d}{suffix}.pdf')
                tasks.append((number, page, reverse, p, prepared, request['deck_name'], filename))
            with zipfile.ZipFile(destination, 'w', compression=zipfile.ZIP_STORED, allowZip64=True) as archive:
                for filename in parallel_map(render_page, tasks, page_workers):
                    archive.write(filename, Path(filename).name)
                    Path(filename).unlink()
        else:
            pdf = new_pdf(destination, p, request['deck_name'])
            for _, page, reverse in pages:
                draw_page(pdf, page, reverse, p, prepared)
            pdf.save()
    artwork = artwork_report(pages[0][1], p, prepared) if p.get('artwork_trial') else None
    if artwork and len(pages) > 1:
        artwork['by_page'] = {str(number): artwork_report(page, p, prepared) for number, page, _ in pages}
    return dict(images=len(sources), cache_hits=hits, image_workers=workers, page_workers=page_workers, artwork=artwork,
                pages=archive_pages(destination) if split else [],
                prepare_seconds=round(prepared_at-started, 3), total_seconds=round(time.monotonic()-started, 3))


if __name__ == '__main__':
    if sys.argv[1] == '--list-pages':
        print(json.dumps(archive_pages(Path(sys.argv[2]))))
    else:
        print(json.dumps(export_pdf(json.loads(Path(sys.argv[1]).read_text(encoding='utf-8')), Path(sys.argv[2]))))
