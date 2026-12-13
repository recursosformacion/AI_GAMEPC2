"""Unit tests for Zenodo, Internet Archive, Wikimedia Commons, and The Session fetchers."""

from __future__ import annotations

import json
from unittest.mock import MagicMock, patch

from src.osap.infrastructure.providers.adapters.generic_provider_adapter import (
    ProviderDefinition,
    ProviderQuery,
    load_definition_from_config,
)
from src.osap.infrastructure.providers.fetchers import (
    ArchiveOrgFetcher,
    TheSessionFetcher,
    WikimediaFetcher,
    ZenodoFetcher,
)


def _def(pid: str, name: str, base_url: str, search_path: str) -> ProviderDefinition:
    return load_definition_from_config(
        pid,
        {
            "provider": {"id": pid, "name": name, "base_url": base_url},
            "endpoints": {"search": {"method": "GET", "path": search_path}},
        },
    )


def _mock_urlopen(payload: dict) -> MagicMock:
    cm = MagicMock()
    cm.__enter__.return_value.read.return_value = json.dumps(payload).encode("utf-8")
    return cm


def test_zenodo_definition_and_fetcher() -> None:
    definition = _def("zenodo", "Zenodo", "https://zenodo.org", "/api/records")
    endpoint = definition.endpoints["search"]
    sample = {
        "hits": {
            "hits": [
                {
                    "id": 1948338,
                    "doi": "10.2307/3356946",
                    "links": {"self_html": "https://zenodo.org/records/1948338"},
                    "metadata": {
                        "title": "Seventh Mass. In Vocal Score",
                        "access_right": "open",
                        "creators": [{"name": "Mozart, W. A."}],
                        "license": {"id": "cc-zero"},
                    },
                    "files": [
                        {
                            "key": "mass.mxl",
                            "links": {"self": "https://zenodo.org/api/records/1948338/files/mass.mxl/content"},
                        },
                        {
                            "key": "readme.txt",
                            "links": {"self": "https://zenodo.org/api/records/1948338/files/readme.txt/content"},
                        },
                    ],
                }
            ]
        }
    }
    with patch("urllib.request.urlopen", return_value=_mock_urlopen(sample)):
        out = ZenodoFetcher().fetch(definition, endpoint, ProviderQuery(query="mozart", limit=5))
    assert out is not None
    works = out["works"]
    assert len(works) == 1
    work = works[0]
    assert work["title"] == "Seventh Mass. In Vocal Score"
    assert work["composer"] == "Mozart, W. A."
    assert work["public_domain"] is True
    assert len(work["resources"]) == 1
    assert work["resources"][0]["format"] == "musicxml"
    assert work["resources"][0]["download_url"].endswith("/mass.mxl/content")


def test_archive_org_definition_and_fetcher() -> None:
    definition = _def("archive_org", "Internet Archive", "https://archive.org", "/advancedsearch.php")
    endpoint = definition.endpoints["search"]
    sample = {
        "response": {
            "docs": [
                {
                    "identifier": "loc-mozart-1881",
                    "title": "Sonata in C major",
                    "creator": ["Wolfgang Amadeus Mozart"],
                    "licenseurl": "https://creativecommons.org/publicdomain/mark/1.0/",
                }
            ]
        }
    }
    with patch("urllib.request.urlopen", return_value=_mock_urlopen(sample)):
        out = ArchiveOrgFetcher().fetch(definition, endpoint, ProviderQuery(query="mozart", limit=5))
    assert out is not None
    works = out["works"]
    assert len(works) == 1
    work = works[0]
    assert work["id"] == "loc-mozart-1881"
    assert work["composer"] == "Wolfgang Amadeus Mozart"
    assert work["public_domain"] is True
    assert work["resources"][0]["format"] == "pdf"
    assert work["resources"][0]["view_url"] == "https://archive.org/details/loc-mozart-1881"


def test_wikimedia_definition_and_fetcher() -> None:
    definition = _def("wikimedia", "Wikimedia Commons", "https://commons.wikimedia.org", "/w/api.php")
    endpoint = definition.endpoints["search"]
    sample = {
        "query": {
            "pages": {
                "97657982": {
                    "pageid": 97657982,
                    "index": 1,
                    "title": "File:Mozart_Requiem_Score.pdf",
                    "imageinfo": [
                        {
                            "url": "https://upload.wikimedia.org/wikipedia/commons/a/ab/Mozart_Requiem_Score.pdf",
                            "descriptionurl": "https://commons.wikimedia.org/wiki/File:Mozart_Requiem_Score.pdf",
                            "mime": "application/pdf",
                            "extmetadata": {
                                "LicenseShortName": {"value": "Public domain"},
                                "Artist": {"value": "<b>W. A. Mozart</b>"},
                            },
                        }
                    ],
                }
            }
        }
    }
    with patch("urllib.request.urlopen", return_value=_mock_urlopen(sample)):
        out = WikimediaFetcher().fetch(definition, endpoint, ProviderQuery(query="mozart", limit=5))
    assert out is not None
    works = out["works"]
    assert len(works) == 1
    work = works[0]
    assert work["title"] == "Mozart Requiem Score"
    assert work["composer"] == "W. A. Mozart"
    assert work["public_domain"] is True
    assert work["resources"][0]["download_url"].endswith("Mozart_Requiem_Score.pdf")


def test_thesession_definition_and_fetcher() -> None:
    definition = _def("thesession", "The Session", "https://thesession.org", "/tunes/search")
    endpoint = definition.endpoints["search"]
    sample = {
        "tunes": [
            {
                "id": 1,
                "name": "Cooley's",
                "url": "https://thesession.org/tunes/1",
                "type": "reel",
            }
        ]
    }
    with patch("urllib.request.urlopen", return_value=_mock_urlopen(sample)):
        out = TheSessionFetcher().fetch(definition, endpoint, ProviderQuery(query="cooley", limit=5))
    assert out is not None
    works = out["works"]
    assert len(works) == 1
    work = works[0]
    assert work["title"] == "Cooley's (reel)"
    assert work["public_domain"] is True
    assert work["resources"][0]["format"] == "abc"
    assert work["resources"][0]["download_url"] == "https://thesession.org/tunes/1/abc"
