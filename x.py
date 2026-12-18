import sys
from pathlib import Path

sys.path.insert(0, str(Path(__file__).resolve().parents[1]))
import AMICI.collect_osm as co  # noqa: E402

SAMPLE = {"elements": [
    {"type": "way", "id": 1, "center": {"lat": 47.4700, "lon": -0.5500},
     "tags": {"leisure": "park", "name": "Jardin du Mail"}},
    {"type": "node", "id": 2, "lat": 47.48, "lon": -0.56,
     "tags": {"amenity": "parking"}},                                 # sans nom -> filtré
    {"type": "node", "id": 3, "lat": 47.9, "lon": -0.56,
     "tags": {"leisure": "park", "name": "Trop loin"}},               # > 10 km -> filtré
    {"type": "way", "id": 4, "center": {"lat": 47.46, "lon": -0.57},
     "tags": {"leisure": "track", "name": "Piste"}},
    {"type": "node", "id": 5, "lat": 47.46, "lon": -0.57, "tags": {"shop": "bakery"}},
]}


def test_conversion_et_filtres():
    rows = co.to_rows(SAMPLE)
    ids = {r["place_id"] for r in rows}
    assert ids == {"osm:way/1", "osm:way/4"}
    assert {r["category"] for r in rows} == {"nature", "sport"}


def test_garder_sans_nom():
    assert len(co.to_rows(SAMPLE, keep_unnamed_parking=True)) == 3


def test_requete_contient_tous_les_tags():
    q = co.build_query()
    assert q.count("around:10000") == len(co.TAGS)
    assert co.download_url().startswith(co.ENDPOINT + "?data=")


def test_csv_meme_schema_que_google(tmp_path):
    import csv
    p = tmp_path / "o.csv"
    co.write_csv(co.to_rows(SAMPLE), str(p))
    header = next(csv.reader(open(p, encoding="utf-8")))
    assert header == co.COLUMNS