import copy
import json
import subprocess
import sys
import tempfile
import unittest
from pathlib import Path

from PIL import Image

from cardforge.render import ROOT, LayoutError, render, save_card, validate
from cardforge.split import READABILITY_FLOOR, fuse_line

SNAPSHOT = ROOT/'data/wear-tear.scryfall.json'
REPEATS = 16  # fits a normal face at 48px, below the floor once reduced
FUSE = 'Fuse (You may cast one or both halves of this card from your hand.)'


def imported():
    with tempfile.TemporaryDirectory() as temp:
        target = Path(temp)/'manifest.json'
        subprocess.run([sys.executable, '-m', 'cardforge', 'import', str(SNAPSHOT), '--out', str(target)],
                       cwd=ROOT, capture_output=True, check=True)
        return json.loads(target.read_text())['cards'][0]


class SplitTests(unittest.TestCase):
    @classmethod
    def setUpClass(cls):
        cls.card = imported()

    def test_import_preserves_both_halves_verbatim(self):
        snapshot = json.loads(SNAPSHOT.read_text())
        card = self.card
        self.assertEqual(card['layout'], 'split')
        self.assertEqual(card['name'], 'Wear // Tear')
        self.assertNotIn('oracle_text', card)
        for half, face in zip(card['halves'], snapshot['card_faces']):
            for key in ('name', 'mana_cost', 'type_line', 'oracle_text'):
                self.assertEqual(half[key], face[key])
        self.assertEqual([h['colors'] for h in card['halves']], [['R'], ['W']])
        self.assertEqual(fuse_line(card), FUSE)
        validate(card)

    def test_proof_sets_fuse_once_and_keeps_halves_readable_and_aligned(self):
        image, report = render(self.card)
        self.assertEqual(image.size, (1500, 2100))
        self.assertEqual(report['status'], 'layout-proof')
        self.assertTrue(report['fuse'])
        self.assertEqual(report['alignment']['fuse']['text'], FUSE)
        self.assertGreaterEqual(report['alignment']['fuse']['font_px'], READABILITY_FLOOR)
        for half, original in zip(report['halves'], self.card['halves']):
            self.assertEqual(half['oracle_text'], original['oracle_text'])
            self.assertNotIn('Fuse', half['panel_text'])
            self.assertGreaterEqual(half['effective_body_font_px'], READABILITY_FLOOR)
        self.assertEqual(report['halves'][0]['type_top'], report['halves'][1]['type_top'])
        self.assertEqual(image.tobytes(), render(self.card)[0].tobytes())

    def test_uneven_halves_share_the_type_bar_line(self):
        card = copy.deepcopy(self.card)
        card['halves'][1]['flavor_text'] = 'What is bound may be unbound, and what is unbound may be bound again.'
        _, report = render(card)
        self.assertEqual(report['halves'][0]['type_top'], report['halves'][1]['type_top'])

    def test_frame_set_and_cosmetics_apply_per_half(self):
        from cardforge.template_sets import validate_set
        card = copy.deepcopy(self.card)
        card['frame_style'] = validate_set(json.loads((ROOT/'examples/frame-set.json').read_text()))
        card['halves'][0]['display_name'] = 'Rust Bloom'
        _, report = render(card)
        self.assertIn('original_name', report['halves'][0]['alignment'])
        self.assertNotIn('original_name', report['halves'][1]['alignment'])

    def test_landscape_art_composes_and_frame_export_is_rotated(self):
        with tempfile.TemporaryDirectory() as temp:
            art = Path(temp)/'art.png'
            Image.new('RGB', (2100, 1500), '#6a4b3c').save(art)
            card = dict(copy.deepcopy(self.card), art='art.png')
            target = save_card(card, Path(temp)/'out', art)
            report = json.loads(target.with_suffix('.report.json').read_text())
            self.assertEqual(report['status'], 'composed')
            self.assertFalse(report['art_resolution']['enlarged'])
            with Image.open(target.with_suffix('.frame.png')) as frame:
                self.assertEqual(frame.size, (1500, 2100))
                self.assertEqual(frame.mode, 'RGBA')
            portrait = Path(temp)/'portrait.png'
            Image.new('RGB', (1500, 2100)).save(portrait)
            with self.assertRaises(LayoutError):
                render(card, portrait)

    def test_no_fuse_bar_when_halves_do_not_share_a_fuse_line(self):
        card = copy.deepcopy(self.card)
        card['halves'][1]['oracle_text'] = 'Destroy target enchantment.'
        self.assertIsNone(fuse_line(card))
        _, report = render(card)
        self.assertFalse(report['fuse'])
        self.assertEqual(report['halves'][0]['panel_text'], card['halves'][0]['oracle_text'])

    def test_invalid_split_structures_are_rejected(self):
        for change in (
            lambda c: c.update(display_name='Alias'),
            lambda c: c.update(flavor_text='Root flavour'),
            lambda c: c.update(name='Wear // Tears'),
            lambda c: c['halves'].pop(),
            lambda c: c['halves'][0].update(art='left.png'),
            lambda c: c['halves'][0].update(type_line='Creature — Cat'),
            lambda c: c['halves'][1].update(id=c['halves'][0]['id']),
        ):
            card = copy.deepcopy(self.card)
            change(card)
            with self.assertRaises(LayoutError):
                validate(card)
        with self.assertRaises(LayoutError):
            validate({**copy.deepcopy(self.card), 'layout': 'normal'})

    def test_text_below_the_floor_after_reduction_fails_instead_of_shrinking(self):
        card = copy.deepcopy(self.card)
        card['halves'][0]['oracle_text'] = ' '.join(['Destroy target artifact, then draw a card.']*REPEATS)
        with self.assertRaisesRegex(LayoutError, 'after the half-card reduction'):
            render(card)

    def test_studio_appearance_controls_map_to_halves(self):
        sys.path.insert(0, str(ROOT/'studio'))
        from verify_result import apply_appearance
        card = copy.deepcopy(self.card)
        apply_appearance(card, {'card': {'customization': {'title_mode': 'custom', 'display_name': 'Rust Bloom // Thread Cut',
                                                           'flavor_mode': 'custom', 'flavor_text': ' // Nothing holds forever.',
                                                           'rarity': 'mythic', 'art_focus': [.4, .3]}}})
        self.assertEqual([h.get('display_name') for h in card['halves']], ['Rust Bloom', 'Thread Cut'])
        self.assertEqual([h.get('flavor_text') for h in card['halves']], [None, 'Nothing holds forever.'])
        self.assertEqual((card['rarity'], card['art_focus']), ('mythic', [.4, .3]))
        self.assertNotIn('display_name', card)
        validate(card)
        apply_appearance(card, {'card': {'customization': {'title_mode': 'original', 'flavor_mode': 'none'}}})
        self.assertFalse(any('display_name' in h or 'flavor_text' in h for h in card['halves']))
        with self.assertRaises(ValueError):
            apply_appearance(card, {'card': {'customization': {'title_mode': 'custom', 'display_name': 'One Title'}}})


if __name__ == '__main__':
    unittest.main()
