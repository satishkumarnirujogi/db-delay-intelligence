from webexport.export import label, next_leg, shard


def test_label_matches_station_display():
    assert label("RE", "3311", "RE3") == "RE3"
    assert label("RE", "21904", "FEX") == "FEX"
    assert label("FLX", "1724", "20") == "FLX 20"
    assert label("ICE", "508", None) == "ICE 508"


def test_shard_matches_the_browser_hash():
    # fixed values: web/js/data.js shardOf() must return the same
    assert [shard(k) for k in ("ICE-508", "FLX-1724", "RE-3311")] == [27, 3, 26]


def test_next_leg_skips_untracked_stations_and_keeps_the_delay():
    names = {"Hannover Hbf": 1, "Berlin Hbf": 2}
    stop = {"eva": 9, "pd": 1000, "ad": 1300}
    assert next_leg(stop, ["Wolfsburg Hbf", "Hannover Hbf", "Berlin Hbf"], names, {1: 600, 2: 6000}) == [1, 1900]
    assert next_leg(stop, ["Wolfsburg Hbf"], names, {1: 600}) is None
    assert next_leg({**stop, "pd": None}, ["Hannover Hbf"], names, {1: 600}) is None
