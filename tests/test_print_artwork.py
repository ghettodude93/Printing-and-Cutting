import unittest

from PIL import Image, ImageDraw
from studio.print_artwork import artwork_regions, black_border, prepare_artwork


def covers(rectangles, x, y):
    return any(left <= x < right and top <= y < bottom for left, top, right, bottom in rectangles)


class ArtworkTests(unittest.TestCase):
    def test_only_uniform_dark_neutral_edges_are_classified_as_black(self):
        card = Image.new('RGB', (630, 880), (14, 15, 16))
        draw = ImageDraw.Draw(card)
        draw.rounded_rectangle((25, 25, 605, 855), 12, fill=(200, 50, 20))
        draw.rectangle((50, 755, 580, 823), fill='white')
        draw.rectangle((0, 0, 10, 10), fill='white')
        self.assertEqual(black_border(card), (14, 15, 16))
        crop, method, color = prepare_artwork(card, card.size, 20, {'method':'auto','enlarge':False}, 2.5, 254)
        self.assertEqual((method, color), ('black', (14, 15, 16)))
        self.assertEqual(crop.getpixel((0, 0)), color)
        self.assertEqual(crop.crop((25, 25, 605, 855)).tobytes(), card.crop((25, 25, 605, 855)).tobytes())
        for color in ['white', 'red', '#102c44']:
            self.assertIsNone(black_border(Image.new('RGB', card.size, color)))
        draw.rectangle((610, 0, 629, 879), fill='yellow')
        self.assertIsNone(black_border(card))

    def test_edge_and_mirror_preserve_trim_and_differ_outside_it(self):
        card = Image.new('RGB', (63, 88), '#8b9230')
        for x in range(63):
            ImageDraw.Draw(card).line((x, 0, x, 87), fill=(60+x*2, 133, 19))
        for option in ('auto', 'edge', 'mirror'):
            prepared, method, color = prepare_artwork(card, card.size, 2, {'method':option,'enlarge':False}, 2.5, 25.4)
            self.assertEqual(prepared.crop((2, 2, 65, 90)).tobytes(), card.tobytes())
            self.assertIsNone(color)
            self.assertEqual(prepared.getpixel((1, 40)), card.getpixel((0, 38)))
            self.assertEqual(prepared.getpixel((0, 40)), card.getpixel((int(method=='mirror'), 38)))

    def test_compatible_waste_extends_across_gap_and_different_edges_split_at_midpoint(self):
        trims = [(0, 0, 63, 88), (65, 0, 128, 88)]
        printable = (-4, -1.5, 138, 96)
        excluded = [(28, 88, 45, 93)]
        common = (14, 15, 16)
        clips, conflicts, limited = artwork_regions(trims, [common, common], printable, excluded)
        self.assertFalse(conflicts)
        self.assertIn(1, limited)
        self.assertTrue(covers(clips[0], 64.8, 40))
        self.assertTrue(covers(clips[1], 63.2, 40))
        self.assertFalse(covers(clips[0], 65.05, 40))
        self.assertFalse(covers(clips[0], 40, 89))
        self.assertFalse(covers(clips[0], 40, -1.8))
        clips, conflicts, _ = artwork_regions(trims, [common, None], printable, excluded)
        self.assertEqual(conflicts, {(1, 2): 1.0})
        self.assertTrue(covers(clips[0], 63.9, 40))
        self.assertFalse(covers(clips[0], 64.1, 40))
        self.assertFalse(covers(clips[1], 63.9, 40))
        self.assertTrue(covers(clips[1], 64.1, 40))

    def test_only_dark_outer_edges_and_compatible_extra_waste_get_more_coverage(self):
        trims = [(0, 0, 63, 88), (67.5, 0, 130.5, 88)]
        printable = (-4, -4, 135, 94)
        masks = [(-2.4, 20, -.8, 40)]
        black = (14, 15, 16)
        clips, conflicts, _ = artwork_regions(trims, [black, black], printable, masks)
        self.assertEqual(conflicts, {})
        self.assertTrue(covers(clips[0], -2.3, 50))
        self.assertFalse(covers(clips[0], -2.6, 50))
        self.assertFalse(covers(clips[0], -2.3, 30))
        self.assertTrue(covers(clips[0], 65.25, 50))
        self.assertTrue(covers(clips[1], 65.25, 50))
        clips, _, _ = artwork_regions(trims, [None, None], printable, masks)
        self.assertFalse(covers(clips[0], -2.3, 50))
        self.assertFalse(covers(clips[0], 65.25, 50))

    def test_half_mm_material_cap_applies_to_compatible_dark_and_other_edges(self):
        trims = [(0, 0, 63, 88), (64, 0, 127, 88), (128, 0, 191, 88)]
        black = (14, 15, 16)
        clips, _, _ = artwork_regions(trims, [black, black, None], (-4, -4, 195, 94),
                                     [(-.5, 20, 0, 40)], .5, .5)
        self.assertTrue(covers(clips[0], 63.49, 40))
        self.assertFalse(covers(clips[0], 63.51, 40))
        self.assertTrue(covers(clips[1], 63.51, 40))
        self.assertFalse(covers(clips[1], 63.49, 40))
        self.assertTrue(covers(clips[2], 127.51, -.49))
        self.assertFalse(covers(clips[2], 127.49, -.49))
        self.assertFalse(covers(clips[0], -.49, 30))

    def test_transparent_corners_are_extended_without_touching_opaque_white(self):
        card = Image.new('RGBA', (630, 880), (4, 7, 11, 0))
        draw = ImageDraw.Draw(card)
        draw.rounded_rectangle((0, 0, 629, 879), 25, fill=(25, 140, 180, 255))
        draw.rectangle((80, 80, 130, 130), fill='white')
        for method in ('auto', 'edge', 'mirror'):
            for bleed in (0, 5, 30):
                result, _, _ = prepare_artwork(card, card.size, bleed,
                    {'method':method,'enlarge':False}, 2.5, 254)
                for x in (0, result.width-1):
                    for y in (0, result.height-1):
                        self.assertEqual(result.getpixel((x,y)), (25, 140, 180))
                self.assertEqual(result.getpixel((100+bleed,100+bleed)), (255,255,255))
                self.assertEqual(result.getpixel((300+bleed,400+bleed)), (25,140,180))

    def test_opaque_white_corner_artwork_is_preserved(self):
        card = Image.new('RGBA', (630,880), '#24a3dc')
        ImageDraw.Draw(card).rectangle((0,0,8,8),fill='white')
        result, method, _ = prepare_artwork(card, card.size, 5,
            {'method':'auto','enlarge':False}, 2.5, 254)
        self.assertEqual(method, 'edge')
        self.assertEqual(result.getpixel((0,0)), (255,255,255))
        self.assertEqual(result.crop((5,5,635,885)).tobytes(),card.convert('RGB').tobytes())

    def test_white_transparency_rim_is_removed_but_white_border_survives(self):
        from studio.print_artwork import fill_transparent_corners, opaque_white_corners
        color = (30, 44, 72, 255)
        for opaque_rim in (False, True):
            card = Image.new('RGBA', (630, 880), (255, 255, 255, 0))
            draw = ImageDraw.Draw(card)
            draw.rounded_rectangle((0, 0, 629, 879), 25, fill=(255, 255, 255, 255 if opaque_rim else 230))
            draw.rounded_rectangle((2, 2, 627, 877), 25, fill=color)
            result = fill_transparent_corners(card, 25)
            for x in (0, 629):
                for y in (0, 879):
                    self.assertEqual(result.getpixel((x, y)), color[:3])
        white_border = Image.new('RGBA', (630, 880), (255, 255, 255, 0))
        draw = ImageDraw.Draw(white_border)
        draw.rounded_rectangle((0, 0, 629, 879), 25, fill='white')
        draw.rectangle((24, 24, 605, 855), fill=color)
        self.assertEqual(fill_transparent_corners(white_border, 25).getpixel((0, 0)), (255, 255, 255))
        ambiguous = Image.new('RGB', (630, 880), '#223344')
        ImageDraw.Draw(ambiguous).rectangle((0, 0, 5, 5), fill='white')
        self.assertTrue(opaque_white_corners(ambiguous, 25))
