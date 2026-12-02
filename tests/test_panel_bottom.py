import copy,json,unittest
from cardforge.render import ROOT,render
from cardforge.frames import PANEL_BOTTOM,PANEL_SHIFT,STATS_BOX
from cardforge.template_sets import migrate_set,validate_set,preview_card,body_points,layout_style,GEOMETRY_VERSION


class PanelBottomTests(unittest.TestCase):
    def test_rules_panel_runs_to_the_side_margin_with_no_footer_gap(self):
        card=preview_card('sorcery',json.loads((ROOT/'examples/frame-set.json').read_text()))
        _,report=render(card)
        self.assertEqual(report['geometry']['rules_panel'][3],2100-78)
        self.assertEqual(max(y for _,y in body_points(layout_style(card),report['type_top'])),PANEL_BOTTOM)
        self.assertEqual(STATS_BOX[1]-PANEL_SHIFT,1916)

    def test_older_frame_sets_move_lower_edge_pieces_with_the_panel_only(self):
        config=json.loads((ROOT/'examples/frame-set.json').read_text())
        config['decorations']=[{'image':'seal.png','box':[125,1938,187,2000]},{'image':'perimeter.png','box':[32,32,1468,2068]},
                               {'image':'bottom-trim.png','box':[48,2020,1452,2068]},{'image':'drips.png','box':[74,1905,1426,2065]}]
        config['ornaments']=[{'kind':'line','points':[[92,1940],[1138,1941]]},{'kind':'line','points':[[40,270],[30,1880]]},{'kind':'polygon','points':[[30,1850],[66,1880],[28,2021]]}]
        old=copy.deepcopy(config);migrate_set(config)
        self.assertEqual(config['geometry_version'],GEOMETRY_VERSION)
        self.assertEqual([d['box'] for d in config['decorations']],[[125,1986,187,2048],[32,32,1468,2068],[48,2020,1452,2068],[74,1953,1426,2113]])
        self.assertEqual(config['ornaments'][0]['points'],[[92,1988],[1138,1989]])
        self.assertEqual(config['ornaments'][1:],old['ornaments'][1:])
        # Idempotent, and frame sets authored on the current geometry are left exactly as written.
        again=copy.deepcopy(config);migrate_set(again);self.assertEqual(again,config)
        current={**copy.deepcopy(old),'geometry_version':GEOMETRY_VERSION};migrate_set(current);self.assertEqual(current['decorations'],old['decorations'])
        validate_set({k:v for k,v in config.items() if k not in ('decorations',)})


if __name__=='__main__':unittest.main()
