"""Pruebas de fusión segura de duplicados del índice y limpieza de title_key."""

from __future__ import annotations

from script.index_works import _clean_title_key
from script.merge_index_duplicates import find_merge_groups


def test_clean_title_key_strips_embedded_composer_at_edges() -> None:
    assert (
        _clean_title_key(
            "Ave verum corpus, KV 618 (Wolfgang Amadeus Mozart)",
            "Wolfgang Amadeus Mozart",
        )
        == "ave verum corpus"
    )
    assert _clean_title_key("Mozart - Ave verum corpus", "Wolfgang Amadeus Mozart") == "ave verum corpus"
    assert _clean_title_key("Ave Verum Corpus W A Mozart", "Wolfgang Amadeus Mozart") == "ave verum corpus"
    # Nunca deja la clave vacía si el título coincide con el apellido
    assert _clean_title_key("Mozart", "Wolfgang Amadeus Mozart") == "mozart"


def test_find_merge_groups_consolidates_kv_and_k_and_embedded_author() -> None:
    rows = [
        {
            "id": 40439,
            "public_id": "index-40439",
            "title": "Ave verum corpus, KV 618 (Wolfgang Amadeus Mozart)",
            "title_key": "ave verum corpus",
            "person_id": "mozart-uuid",
            "composer_name": "Wolfgang Amadeus Mozart",
            "catalogue": "KV 618",
            "reps": 52,
        },
        {
            "id": 57422,
            "public_id": "index-57422",
            "title": "Ave verum corpus, KV 618",
            "title_key": "ave verum corpus wolfgang amadeus mozart",
            "person_id": "mozart-uuid",
            "composer_name": "Wolfgang Amadeus Mozart",
            "catalogue": "K 618",
            "reps": 3,
        },
        {
            "id": 87685,
            "public_id": "index-87685",
            "title": "Ave Verum Corpus",
            "title_key": "ave verum corpus w a mozart",
            "person_id": "mozart-uuid",
            "composer_name": "Wolfgang Amadeus Mozart",
            "catalogue": "K 618",
            "reps": 1,
        },
    ]
    merges = find_merge_groups(rows)
    assert len(merges) == 1
    winner, losers = merges[0]
    assert winner["id"] == 40439
    assert {loser["id"] for loser in losers} == {57422, 87685}


def test_find_merge_groups_never_merges_different_catalogues_or_numbers() -> None:
    rows = [
        {
            "id": 1,
            "public_id": "index-1",
            "title": "Symphony No. 1",
            "title_key": "symphony",
            "person_id": "p1",
            "composer_name": "Ludwig van Beethoven",
            "catalogue": "Op. 21",
            "reps": 10,
        },
        {
            "id": 2,
            "public_id": "index-2",
            "title": "Symphony No. 2",
            "title_key": "symphony",
            "person_id": "p1",
            "composer_name": "Ludwig van Beethoven",
            "catalogue": "Op. 36",
            "reps": 8,
        },
        {
            "id": 3,
            "public_id": "index-3",
            "title": "Ave Maria",
            "title_key": "ave maria",
            "person_id": "p2",
            "composer_name": "Franz Schubert",
            "catalogue": "D. 839",
            "reps": 12,
        },
        {
            "id": 4,
            "public_id": "index-4",
            "title": "Ave Maria",
            "title_key": "ave maria",
            "person_id": "p2",
            "composer_name": "Franz Schubert",
            "catalogue": "D. 100",
            "reps": 5,
        },
    ]
    assert find_merge_groups(rows) == []
