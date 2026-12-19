"""Tests de seguridad OMR: protección SSRF en source_url y token temporal firmado de vista."""

from __future__ import annotations

import time

from src.osap.api.http.omr import (
    _sign_omr_view_token,
    _validate_omr_source_url,
    _verify_omr_view_token,
)


def test_source_url_rejects_ssrf_and_unknown_hosts() -> None:
    for bad_url in (
        "http://127.0.0.1:8000/api/v1/health",
        "http://localhost/admin",
        "http://169.254.169.254/latest/meta-data/",
        "http://10.0.0.1/score.pdf",
        "https://evil.example.com/score.pdf",
        "file:///etc/passwd",
        "https://user:pass@imslp.org/score.pdf",
        "https://imslp.org:8443/score.pdf",
    ):
        ok, _is_own, _err = _validate_omr_source_url(bad_url)
        assert not ok, f"Debió rechazar {bad_url}"


def test_source_url_accepts_own_storage() -> None:
    ok, is_own, err = _validate_omr_source_url(
        "https://storage.openmusicrepository.com/api/v1/files/abc/download"
    )
    assert ok, err
    assert is_own is True


def test_view_token_bound_to_job_and_expiry() -> None:
    tok = _sign_omr_view_token("job-123", ttl_seconds=120)
    assert _verify_omr_view_token("job-123", tok) is True
    assert _verify_omr_view_token("job-999", tok) is False
    assert _verify_omr_view_token("job-123", tok[:-2] + "00") is False
    assert _verify_omr_view_token("job-123", None) is False
    assert _verify_omr_view_token("job-123", "1") is False

    # Token caducado
    past_exp = int(time.time()) - 10
    _exp, sig = tok.split(".", 1)
    assert _verify_omr_view_token("job-123", f"{past_exp}.{sig}") is False
