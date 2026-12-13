"""Local artwork extension and print-only clipping for the supervised sheet."""
from math import floor

import numpy as np
from PIL import Image, ImageFilter, ImageOps


TARGET_MM = 2.0
BLACK_TARGET_MM = 2.5
METHODS = (None, 'black', 'edge', 'mirror')


def black_border(image):
    """Recognize four dark, neutral, relatively uniform side bands in RGB."""
    rgb = np.asarray(image.convert('RGB'))
    height, width = rgb.shape[:2]
    # Skip rounded corners and inspect three distances into each edge.
    rows = np.linspace(.18 * height, .82 * height, 45, dtype=int)
    cols = np.linspace(.18 * width, .82 * width, 45, dtype=int)
    distances = np.maximum(1, (width * np.array([.006, .012, .02])).astype(int))
    bands = [rgb[rows[:, None], distances], rgb[rows[:, None], width-1-distances],
             rgb[distances[:, None], cols], rgb[height-1-distances[:, None], cols]]
    medians = []
    for band in bands:
        pixels = band.reshape(-1, 3).astype(int)
        dark = (pixels.max(axis=1) <= 52) & (np.ptp(pixels, axis=1) <= 15)
        if dark.mean() < .94:
            return None
        median = np.median(pixels, axis=0)
        if np.percentile(np.abs(pixels - median).max(axis=1), 90) > 15:
            return None
        medians.append(median)
    if np.ptp(medians, axis=0).max() > 12:
        return None
    return tuple(np.median(medians, axis=0).astype(int).tolist())


def near_white(rgb):
    return (rgb.min(axis=-1) >= 215) & (np.ptp(rgb, axis=-1) <= 32)


def opaque_white_corners(image, radius_px):
    """Flag bright opaque corner patches whose intended color is ambiguous."""
    pixels = np.asarray(image.convert('RGBA'))
    depth = max(1, int(radius_px))
    for sy, sx in ((1,1), (-1,1), (1,-1), (-1,-1)):
        corner = pixels[::sy, ::sx][:depth, :depth]
        if np.all(corner[:2, :2, 3] == 255) and np.all(near_white(corner[:2, :2, :3])):
            inner = corner[-max(1,depth//3):, -max(1,depth//3):, :3]
            if not np.all(near_white(inner)):
                return True
    return False


def fill_transparent_corners(image, radius_px):
    """Extend nearby opaque artwork into edge-connected transparency at each corner."""
    if image.mode != 'RGBA':
        return image
    pixels = np.array(image)
    extent = min(int(np.ceil(1.5 * radius_px)), min(image.size) // 2)
    rim_depth = max(2, int(np.ceil(radius_px * .16)))
    for flip_y, flip_x in ((False, False), (True, False), (False, True), (True, True)):
        corner = pixels[::-1 if flip_y else 1, ::-1 if flip_x else 1][:extent, :extent]
        if not extent or corner[0, 0, 3] == 255:
            continue
        # Along each inward diagonal, use the first opaque pixel. Stop at the
        # opaque boundary so transparent detail elsewhere in the face is left alone.
        repaired_rim = np.zeros(corner.shape[:2], dtype=bool)
        for offset in range(1 - extent, extent):
            steps = np.arange(extent - abs(offset))
            y, x = steps + max(0, offset), steps + max(0, -offset)
            diagonal = corner[y, x]
            valid = np.flatnonzero(diagonal[:, 3] == 255)
            if not valid.size or not valid[0]:
                continue
            edge = valid[0]
            # A pale matte can remain in partial alpha and even in the first
            # opaque pixels. Require a narrow, visible pale band and darker
            # opaque artwork just inside it. Broad white borders stay white.
            start = max(0, edge - rim_depth)
            stop = min(len(diagonal), edge + rim_depth + 1)
            band = diagonal[start:stop]
            pale = near_white(band[:, :3]) & (band[:, 3] >= 24)
            candidates = np.flatnonzero((band[:, 3] == 255) & (band[:, :3].max(axis=1) <= 210))
            if np.any(pale[:edge-start+1]) and candidates.size:
                donor = start + candidates[0]
                if donor >= edge and not np.any(pale[donor-start:]):
                    corner[y[:donor], x[:donor], :3] = diagonal[donor, :3]
                    corner[y[:donor], x[:donor], 3] = 255
                    repaired_rim[y[:donor], x[:donor]] = True
                    continue
            alpha = diagonal[:edge, 3:4].astype(np.uint16)
            color = diagonal[edge, :3].astype(np.uint16)
            corner[y[:edge], x[:edge], :3] = (diagonal[:edge, :3] * alpha + color * (255-alpha) + 127) // 255
            corner[y[:edge], x[:edge], 3] = 255
        if np.any(repaired_rim):
            # Smooth donor-to-donor bands only in the repaired region.
            smooth = Image.fromarray(corner[:, :, :3]).filter(ImageFilter.GaussianBlur(max(1, radius_px / 16)))
            corner[:, :, :3][repaired_rim] = np.asarray(smooth)[repaired_rim]
    repaired = Image.fromarray(pixels)
    flattened = Image.new('RGB', repaired.size, 'white')
    flattened.paste(repaired, mask=repaired.getchannel('A'))
    return flattened


def prepare_artwork(image, size, bleed, options, radius, ppi, bottom_extra=0):
    # Fit the whole source, filling any aspect-ratio padding with its edge colors.
    if image.mode == 'RGBA':
        scale = min(target / actual for target, actual in zip(size, image.size))
        image = fill_transparent_corners(image, radius * ppi / (25.4 * scale) if options['method'] != 'off' else 0)
    image = ImageOps.contain(image, size, method=Image.Resampling.LANCZOS)
    x, y = (target - actual for target, actual in zip(size, image.size))
    if x or y:
        image = Image.fromarray(np.pad(np.asarray(image), ((y//2, y-y//2), (x//2, x-x//2), (0, 0)), mode='edge'))
    method = options['method']
    color = black_border(image) if method == 'auto' else None
    if options['enlarge']:
        # Centered uniform zoom, capped at 0.75 mm per side of the longer axis.
        scale = max(size) / max(1, max(size) - 1.5 * ppi / 25.4)
        zoomed = image.resize(tuple(round(length * scale) for length in size), Image.Resampling.LANCZOS)
        x, y = ((new - old) // 2 for old, new in zip(size, zoomed.size))
        image = zoomed.crop((x, y, x + size[0], y + size[1]))
    if color:
        method = 'black'
        pixels = np.array(image)
        r = min(floor(radius * ppi / 25.4), min(size)//2)
        if r:
            y, x = np.ogrid[:r, :r]
            outside = (r - .5 - x)**2 + (r - .5 - y)**2 > r*r
            for flip_y, flip_x in [(False, False), (False, True), (True, False), (True, True)]:
                view = pixels[::-1 if flip_y else 1, ::-1 if flip_x else 1]
                view[:r, :r][outside] = color
        return Image.fromarray(pixels), method, color
    method = 'mirror' if method == 'mirror' else 'edge'
    if bleed or bottom_extra:
        pixels = np.asarray(image)
        # Symmetric means the first pixel beyond the seam matches the edge.
        image = Image.fromarray(np.pad(pixels, ((bleed, bleed + bottom_extra), (bleed, bleed), (0, 0)),
                                       mode='symmetric' if method == 'mirror' else 'edge'))
    return image, method, None


def box(rectangle):
    return (rectangle['x'], rectangle['y'], rectangle['x'] + rectangle['w'],
            rectangle['y'] + rectangle['h'])


def intersect(a, b):
    clip = (max(a[0], b[0]), max(a[1], b[1]), min(a[2], b[2]), min(a[3], b[3]))
    return clip if clip[0] < clip[2] and clip[1] < clip[3] else None


def subtract(pieces, blocked):
    result = []
    for a in pieces:
        b = intersect(a, blocked)
        if not b:
            result.append(a)
            continue
        for part in [(a[0], a[1], b[0], a[3]), (b[2], a[1], a[2], a[3]),
                     (b[0], a[1], b[2], b[1]), (b[0], b[3], b[2], a[3])]:
            if part[0] < part[2] and part[1] < part[3]:
                result.append(part)
    return result


def expand(rectangle, distance):
    return tuple(value + (-distance if i < 2 else distance) for i, value in enumerate(rectangle))


def split_overlap(a, b, overlap):
    """Bisect a trim-to-trim gap where two dissimilar extensions compete."""
    gaps = [(b[i] - a[i+2], i, True) for i in (0, 1)]
    gaps += [(a[i] - b[i+2], i, False) for i in (0, 1)]
    gap, axis, first = max(gaps, key=lambda item: (round(item[0], 8), -item[1]))
    midpoint = (a[axis+2] if first else b[axis+2]) + gap / 2
    blocked = list(overlap)
    blocked[axis if first else axis+2] = midpoint
    return intersect(overlap, blocked), gap


def artwork_regions(trims, colors, printable, exclusions, target=TARGET_MM, black_target=BLACK_TARGET_MM, extensions=None):
    """Return disjoint per-card clips except where compatible dark waste can overlap."""
    extended = extensions if extensions is not None else [expand(trim, black_target if color is not None else target)
                for trim, color in zip(trims, colors)]
    regions, conflicts, limited = [], {}, set()
    for i, own in enumerate(trims):
        frame = intersect(extended[i], printable)
        parts = [frame] if frame else []
        if frame != extended[i]:
            limited.add(i+1)
        for zone in exclusions:
            if intersect(extended[i], zone):
                limited.add(i+1)
                parts = subtract(parts, zone)
        for j, neighbor in enumerate(trims):
            if j == i:
                continue
            overlap = intersect(extended[i], extended[j])
            if not overlap:
                continue
            # Prevent extension across the neighboring card face, even for black.
            parts = subtract(parts, neighbor)
            if intersect(extended[i], neighbor):
                limited.add(i+1)
            a, b = colors[i], colors[j]
            if a is not None and b is not None and max(abs(x-y) for x,y in zip(a,b)) <= 12:
                continue
            blocked, gap = split_overlap(own, neighbor, overlap)
            if blocked:
                parts = subtract(parts, blocked)
                conflicts[tuple(sorted((i+1, j+1)))] = round(gap/2, 2)
        regions.append(parts)
    return regions, conflicts, limited
