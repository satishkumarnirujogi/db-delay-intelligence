from webexport.build_rails import alike, encode, norm, short, simplify


def test_names_match_across_sources():
    assert norm("Frankfurt(M) Flughafen Fernbf") == norm("Frankfurt (Main) Flughafen Fernbahnhof")
    assert short("Hamm(Westf)Hbf") == short("Hamm (Westfalen)")


def test_simplify_keeps_ends_and_real_bends():
    line = [(10.0, 50.0), (10.05, 50.00001), (10.1, 50.0), (10.1, 50.1)]
    assert simplify(line, 60) == [line[0], line[2], line[3]]


def test_encode_is_relative():
    assert encode([(10.0, 50.0), (10.001, 49.999)]) == [100000, 500000, 10, -10]


def test_alike_tells_two_lines_apart():
    a = [(7.0, 50.0), (8.0, 50.0)]
    assert alike(a, [(7.0, 50.001), (7.5, 50.0), (8.0, 50.0)])
    assert not alike(a, [(7.0, 50.0), (7.5, 50.2), (8.0, 50.0)])
