"""核對 RULES.md 與規則引擎是否一致。規則書的台數表會直接被讀進來比對。"""

import os
import re
import sys
import unittest

ROOT = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))
sys.path.insert(0, ROOT)

from backend.game_engine import STATE_PLAYER_TURN, GameEngine
from backend.rules import calculate_fan, get_ting_tiles


def tiles(text):
    """"123m 55z" -> ["1m", "2m", "3m", "5z", "5z"]"""
    return [rank + group[-1] for group in text.split() for rank in group[:-1]]


def pon(tile):
    return {"type": "PON", "tile": tile, "tiles": [tile] * 3}


def chi(text):
    return {"type": "CHI", "tile": tiles(text)[0], "tiles": tiles(text)}


def kang(tile, kind="KANG"):
    if kind == "ANKANG":
        return {"type": kind, "tile": tile, "tiles": ["BACK", tile, tile, "BACK"], "concealed": True}
    return {"type": kind, "tile": tile, "tiles": [tile] * 4}


def rulebook_fans():
    with open(os.path.join(ROOT, "RULES.md"), encoding="utf-8") as handle:
        section = handle.read().split("## 9. 台數表")[1].split("## 10.")[0]
    rows = re.findall(r"^\| ([^|]+?) \| (?:每\S+ )?(\d+) \|", section, re.M)
    return {name: int(value) for name, value in rows}


def score(hand, melds=(), win=None, zimo=False, seat=1, **options):
    result = calculate_fan(tiles(hand), list(melds), win, zimo, seat, 0, **options)
    assert sum(item["value"] for item in result["breakdown"]) == result["total"]
    return {item["name"]: item["value"] for item in result["breakdown"]}


WAIT_9M = "111222333444555m 9m"


class RulebookTableTests(unittest.TestCase):
    """台數表每一列都要有實際牌型，且算出的台數與規則書相同。"""

    def scenarios(self):
        mixed = "123m 456m 789p 234s 5"
        return {
            "底": score(mixed + "6s 11p", win="4s"),
            "莊家": score(mixed + "6s 11p", win="4s", seat=0, is_dealer=True),
            "連莊": score(mixed + "6s 11p", win="4s", seat=0, is_dealer=True, lian_zhuang=1),
            "自摸": score("456m 789p 234s 567s 11p", [chi("123m")], "7s", True),
            "門清自摸": score(mixed + "67s 11p", win="7s", zimo=True),
            "門清": score(mixed + "6s 11p", win="4s"),
            "宣告聽牌": score(mixed + "6s 11p", win="4s", is_declared_ting=True),
            "地聽": score(mixed + "6s 11p", win="4s", is_declared_ting=True, is_di_ting=True),
            "獨聽": score("123m 456m 789p 234s 57s 11p", win="6s"),
            "平胡": score(mixed + "6s 11p", win="4s"),
            "碰碰胡": score("111m 333p 555s 99s 22z", [pon("7p")], "9s"),
            "混一色": score("123m 456m 789m 222z 5m", [], "5m") ,
            "清一色": score("123m 456m 789m 234m 5m", win="5m"),
            "字一色": score("111z 222z 333z 55z 66z", [pon("7z")], "5z"),
            "三暗刻": score("111m 333p 555s 45m 99s", [chi("123s")], "6m"),
            "四暗刻": score("111m 333p 555s 777p 45m 99s", win="6m"),
            "五暗刻": score("111m 333p 555s 777p 222z 9s", win="9s"),
            "三槓子": score("45m 99s 123s", [kang("1m"), kang("3p", "BUKANG"), kang("5s", "ANKANG")], "6m"),
            "四槓子": score("45m 99s", [kang("1m"), kang("3p"), kang("5s"), kang("7p")], "6m"),
            "五槓子": score("9s", [kang("1m"), kang("3p"), kang("5s"), kang("7p"), kang("2z")], "9s"),
            "半求人": score("99s", [chi("123m"), chi("456m"), pon("7p"), pon("2s"), chi("456s")], "9s", True),
            "全求人": score("9s", [chi("123m"), chi("456m"), pon("7p"), pon("2s"), chi("456s")], "9s"),
            "三元牌": score("123m 456m 78p 11p", [pon("5z"), chi("234s")], "9p"),
            "小三元": score("123m 456m 78p 77z", [pon("5z"), pon("6z")], "9p"),
            "大三元": score("123m 78p 11p", [pon("5z"), pon("6z"), pon("7z")], "9p"),
            "門風": score("123m 456m 78p 11p", [pon("2z"), chi("234s")], "9p"),
            "圈風": score("123m 456m 78p 11p", [pon("1z"), chi("234s")], "9p"),
            "小四喜": score("123m 78p 44z", [pon("1z"), pon("2z"), pon("3z")], "9p"),
            "大四喜": score("78p 11p", [pon("1z"), pon("2z"), pon("3z"), pon("4z")], "9p"),
            "搶槓": score(mixed + "6s 11p", win="4s", is_qiang_gang=True),
            "槓上開花": score(mixed + "67s 11p", win="7s", zimo=True, is_gang_shang=True),
            "海底撈月": score(mixed + "67s 11p", win="7s", zimo=True, is_haidi=True),
            "河底撈魚": score(mixed + "6s 11p", win="4s", is_hedi=True),
            "天胡": score(mixed + "67s 11p", win="7s", zimo=True, seat=0, is_dealer=True, is_tian_hu=True),
            "地胡": score(mixed + "67s 11p", win="7s", zimo=True, is_di_hu=True),
            "人胡": score(mixed + "6s 11p", win="4s", is_ren_hu=True),
            "正花": score(mixed + "6s 11p", win="4s", flowers=["2f"]),
            "花槓": score(mixed + "6s 11p", win="4s", flowers=["1f", "2f", "3f", "4f"]),
        }

    def test_every_row_matches_the_engine(self):
        rulebook = rulebook_fans()
        scenarios = self.scenarios()
        self.assertEqual(set(rulebook) - {"八仙過海", "七搶一"}, set(scenarios))
        for name, breakdown in scenarios.items():
            with self.subTest(name):
                matched = [value for key, value in breakdown.items() if key.split(" ")[0] == name]
                self.assertEqual(matched, [rulebook[name]], breakdown)
        self.assertEqual(GameEngine().rules.flower_win_fan, rulebook["八仙過海"])
        self.assertEqual(GameEngine().rules.flower_win_fan, rulebook["七搶一"])

    def test_documented_exclusions(self):
        fans = self.scenarios()
        self.assertNotIn("碰碰胡", fans["字一色"])
        self.assertNotIn("獨聽", fans["全求人"])
        self.assertNotIn("獨聽", fans["半求人"])
        self.assertNotIn("自摸", fans["門清自摸"])
        for name in ("天胡", "地胡"):
            self.assertFalse({"自摸", "門清自摸", "門清"} & set(fans[name]))
        self.assertNotIn("門清", fans["人胡"])
        self.assertNotIn("宣告聽牌", fans["地聽"])
        self.assertFalse([n for n in fans["花槓"] if n.startswith("正花")])
        self.assertFalse([n for n in fans["大三元"] if n.startswith("三元牌")])
        self.assertFalse([n for n in fans["大四喜"] if n.startswith(("門風", "圈風"))])

    def test_one_hand_is_scored_with_one_interpretation(self):
        # 111222333m 可看成三刻子或三順子，平胡與三暗刻不能同時計。
        fans = score("111222333m 456p 67p 55s", win="8p")
        self.assertFalse({"平胡", "三暗刻"} <= set(fans), fans)
        self.assertTrue({"平胡", "三暗刻"} & set(fans), fans)

    def test_wait_on_a_fifth_copy_is_not_ting(self):
        others = [pon("1p"), pon("2p"), pon("3p"), pon("4p")]
        self.assertEqual(get_ting_tiles(["5m"], [pon("6m"), *others]), ["5m"])
        self.assertEqual(get_ting_tiles(["5m"], [pon("5m"), pon("1p"), pon("2p"), pon("3p"), pon("4p")]), [])


class RulebookFlowTests(unittest.TestCase):
    def make_game(self, current=0):
        game = GameEngine()
        for idx in range(4):
            game.add_player(f"u{idx}", f"P{idx}")
        game.state = STATE_PLAYER_TURN
        game.current_turn_idx = current
        game.wall = ["9s"] * 40
        return game

    def mid_game(self, current):
        game = self.make_game(current)
        game.total_discard_count = 20
        game.opening_claim_occurred = True
        for uid in ("u0", "u1", "u2", "u3"):
            game.normal_draw_counts[uid] = 5
            game.discard_counts[uid] = 5
        return game

    @staticmethod
    def names(result):
        return {item["name"] for item in result["payload"]["score_breakdown"]["breakdown"]}

    def test_self_draw_needs_a_complete_hand(self):
        game = self.mid_game(1)
        game.players[1].hand = tiles("147m 147p 147s 1234567z 9s")
        with self.assertRaises(ValueError):
            game.apply_self_action("u1", "HU", "9s")
        self.assertEqual(game.state, STATE_PLAYER_TURN)

    def test_dealer_streak_is_only_between_dealer_and_winner(self):
        totals = []
        for streak in (0, 3):
            game = self.mid_game(1)
            game.lian_zhuang = streak
            game.players[1].hand = tiles(WAIT_9M) + ["9m"]
            payload = game.apply_self_action("u1", "HU", "9m")["payload"]
            pay = payload["payment_units_by_uid"]
            self.assertEqual(pay["u2"], pay["u3"])
            self.assertEqual(pay["u0"] - pay["u2"], 1 + streak * 2)
            totals.append(pay["u2"])
        self.assertEqual(totals[0], totals[1])

    def test_dealer_streak_on_flower_win_is_only_for_the_dealer(self):
        game = self.mid_game(1)
        game.lian_zhuang = 2
        game.players[1].hand = tiles("147m 147p 147s 1234567z")
        game.players[1].flowers = [f"{rank}f" for rank in range(1, 9)]
        game._update_flower_win_candidate(game.players[1], initial=False)
        pay = game.resolve_pending_flower_win()["payload"]["payment_units_by_uid"]
        self.assertEqual(pay, {"u0": 9 + 5, "u2": 9, "u3": 9})

    def test_di_hu_is_only_the_untouched_first_draw(self):
        first = self.make_game(1)
        first.players[1].hand = tiles(WAIT_9M) + ["9m"]
        first.normal_draw_counts["u1"] = 1
        self.assertIn("地胡", self.names(first.apply_self_action("u1", "HU", "9m")))

        # 第一巡打過牌後明槓，補牌自摸。
        later = self.make_game(0)
        later.normal_draw_counts["u1"] = 1
        later.discard_counts["u1"] = 1
        later.total_discard_count = 5
        later.players[0].hand = ["1m"]
        later.players[1].hand = tiles(WAIT_9M)
        later.wall[-1] = "9m"
        later.discard_tile("u0", 0)
        later.apply_claim_action(later.submit_response("u1", "KANG")["action"])
        names = self.names(later.apply_self_action("u1", "HU", "9m"))
        self.assertNotIn("地胡", names)
        self.assertIn("槓上開花", names)

        # 第一次摸牌後先暗槓，補牌自摸。
        concealed = self.make_game(1)
        concealed.normal_draw_counts["u1"] = 1
        concealed.players[1].hand = tiles("1111222333444555m 9m")
        concealed.wall[-1] = "9m"
        concealed.apply_self_action("u1", "ANKANG", "1m")
        self.assertNotIn("地胡", self.names(concealed.apply_self_action("u1", "HU", "9m")))

    def test_kang_instead_of_winning_is_guoshui(self):
        game = self.mid_game(1)
        player = game.players[1]
        player.hand = tiles("1111m 23m 456p 789p 123s 99s")
        game.last_drawn_tile = "1m"
        self.assertIn("HU", {a["type"] for a in game.check_self_actions()})
        game.apply_self_action("u1", "ANKANG", "1m")
        self.assertTrue(player.guoshui)

    def test_forbidden_mingkang_win_does_not_cause_guoshui(self):
        game = self.mid_game(1)
        player = game.players[1]
        player.hand = tiles("222333444555m 9m")
        player.melds = [kang("1m")]
        player.declared_ting = player.di_ting = player.di_ting_valid = True
        game.wall[-1] = "9m"
        game.draw_replacement_tile(player, source="MINGKANG")
        game.discard_tile("u1", player.hand.index("9m"))
        self.assertFalse(player.guoshui)
        self.assertTrue(player.di_ting_valid)

    def test_no_kang_right_after_chi_or_pon(self):
        game = self.mid_game(0)
        game.players[0].hand = ["5m"]
        player = game.players[2]
        player.hand = tiles("555m 7777p 123s 456s 1z 2z 3z")
        game.discard_tile("u0", 0)
        game.apply_claim_action(game.submit_response("u2", "PON")["action"])
        self.assertFalse({"ANKANG", "BUKANG"} & {a["type"] for a in game.check_self_actions()})
        for kind, tile in (("ANKANG", "7p"), ("BUKANG", "5m")):
            with self.assertRaises(ValueError):
                game.apply_self_action("u2", kind, tile)
        game.discard_tile("u2", player.hand.index("1z"))
        game.current_turn_idx = 1
        game.advance_turn()
        self.assertTrue({"ANKANG", "BUKANG"} <= {a["type"] for a in game.check_self_actions()})

    def test_flower_win_does_not_bypass_guoshui(self):
        game = self.mid_game(1)
        player = game.players[1]
        player.hand = tiles(WAIT_9M) + ["9m"]
        player.guoshui = True
        player.flowers = [f"{rank}f" for rank in range(1, 9)]
        game._update_flower_win_candidate(player, initial=False)
        self.assertNotIn("清一色", self.names(game.resolve_pending_flower_win()))

    def test_flower_replacement_counts_as_gang_shang(self):
        game = self.mid_game(0)
        game.players[1].hand = tiles(WAIT_9M)
        game.wall[0], game.wall[-1] = "1f", "9m"
        game.advance_turn()
        self.assertIn("槓上開花", self.names(game.apply_self_action("u1", "HU", "9m")))


if __name__ == "__main__":
    unittest.main()
