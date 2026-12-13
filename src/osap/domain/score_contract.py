"""Contrato serializable mínimo de `Score` (frontera OSAP → Chorus).

Define el documento JSON de una obra validada (`ScoreContract`) y sus adaptadores
(`score_to_contract`, `contract_to_score`) para entregar partituras validadas a
Chorus sin acoplar ambos repositorios.
"""

from __future__ import annotations

import json
from dataclasses import dataclass, field
from typing import TYPE_CHECKING

if TYPE_CHECKING:
    from src.osap.domain.score import Score

CONTRACT_SCHEMA_VERSION = 1
_UNREADABLE_LEVEL = 0
_MAX_QUALITY_LEVEL = 4
_MARKER_CONTENT = b""
_MARKER_SCORE_ID = "contract-score"


class ContractError(ValueError):
    """Contrato inválido o incompatible (mensaje seguro, sin internals)."""


@dataclass(frozen=True)
class Structure:
    parts: int | None = None
    measures: int | None = None
    notes: int | None = None
    voices: int | None = None
    has_lyrics: bool | None = None


@dataclass(frozen=True)
class Quality:
    level: int
    report: dict[str, float] = field(default_factory=dict)


@dataclass(frozen=True)
class Diagnostics:
    errors: list[str] = field(default_factory=list)
    warnings: list[str] = field(default_factory=list)


@dataclass(frozen=True)
class ScoreContract:
    schema_version: int = CONTRACT_SCHEMA_VERSION
    title: str | None = None
    composer: str | None = None
    structure: Structure | None = None
    quality: Quality | None = None
    diagnostics: Diagnostics | None = None

    def to_dict(self) -> dict[str, object]:
        doc: dict[str, object] = {
            "schema_version": self.schema_version,
            "title": self.title,
            "composer": self.composer,
        }
        if self.structure is not None:
            doc["structure"] = {
                "parts": self.structure.parts,
                "measures": self.structure.measures,
                "notes": self.structure.notes,
                "voices": self.structure.voices,
                "has_lyrics": self.structure.has_lyrics,
            }
        if self.quality is not None:
            doc["quality"] = {
                "level": self.quality.level,
                "report": dict(self.quality.report),
            }
        if self.diagnostics is not None:
            doc["diagnostics"] = {
                "errors": list(self.diagnostics.errors),
                "warnings": list(self.diagnostics.warnings),
            }
        return doc

    def to_json(self) -> str:
        return json.dumps(self.to_dict(), ensure_ascii=False)

    @classmethod
    def from_dict(cls, doc: object) -> ScoreContract:
        if not isinstance(doc, dict):
            raise ContractError("El contrato debe ser un objeto JSON.")
        version = doc.get("schema_version")
        if not isinstance(version, int) or isinstance(version, bool):
            raise ContractError("El contrato debe incluir un schema_version.")
        if version != CONTRACT_SCHEMA_VERSION:
            raise ContractError(f"schema_version {version} no soportada.")
        title = _optional_str(doc.get("title"), "title")
        composer = _optional_str(doc.get("composer"), "composer")
        structure = _parse_structure(doc.get("structure"))
        quality = _parse_quality(doc.get("quality"))
        diagnostics = _parse_diagnostics(doc.get("diagnostics"))
        if structure is None or quality is None:
            raise ContractError("El contrato debe incluir structure y quality.")
        return cls(
            schema_version=version,
            title=title,
            composer=composer,
            structure=structure,
            quality=quality,
            diagnostics=diagnostics,
        )

    @classmethod
    def from_json(cls, text: str) -> ScoreContract:
        try:
            doc = json.loads(text)
        except (TypeError, ValueError) as exc:
            raise ContractError("El contrato no es un JSON válido.") from exc
        return cls.from_dict(doc)


def score_to_contract(score: Score) -> ScoreContract:
    """Serializa un `Score` real de OSAP al contrato (datos mínimos que usa Chorus)."""
    metadata = score.metadata
    report = metadata.get("quality_report")
    if isinstance(report, dict):
        quality_report: dict[str, float] = {str(key): float(value) for key, value in report.items()}
    else:
        dimensions = getattr(report, "dimensions", {})
        quality_report = {
            str(getattr(dimension, "value", str(dimension))): float(value)
            for dimension, value in dimensions.items()
        }
    return ScoreContract(
        schema_version=1,
        title=score.title,
        composer=score.composer,
        structure=Structure(
            parts=_coerce_int(metadata.get("parts")),
            measures=_coerce_int(metadata.get("measures")),
            notes=_coerce_int(metadata.get("notes")),
            voices=_coerce_int(metadata.get("voices")),
            has_lyrics=_coerce_bool(metadata.get("has_lyrics")),
        ),
        quality=Quality(
            level=score.quality_level.value,
            report=quality_report,
        ),
        diagnostics=Diagnostics(
            errors=_coerce_str_list(metadata.get("errors")),
            warnings=_coerce_str_list(metadata.get("warnings")),
        ),
    )


def contract_to_score(contract: ScoreContract) -> Score:
    """Reconstruye un `Score` de OSAP desde el contrato."""
    if contract.quality is None or contract.structure is None:
        raise ValueError("El contrato debe incluir structure y quality.")

    from src.osap.domain.quality_level import QualityLevel
    from src.osap.domain.quality_report import QualityDimension, QualityReport
    from src.osap.domain.score import Score
    from src.osap.domain.value_objects import ScoreId

    structure = contract.structure
    quality = contract.quality
    diagnostics = contract.diagnostics or Diagnostics()
    known = {dimension.value for dimension in QualityDimension}
    quality_report = QualityReport(
        {
            QualityDimension(name): float(score)
            for name, score in quality.report.items()
            if name in known
        }
    )
    return Score(
        score_id=ScoreId(_MARKER_SCORE_ID),
        content=_MARKER_CONTENT,
        title=contract.title,
        composer=contract.composer,
        quality_level=QualityLevel(quality.level),
        metadata={
            "valid": quality.level > 0,
            "errors": list(diagnostics.errors),
            "warnings": list(diagnostics.warnings),
            "parts": structure.parts,
            "measures": structure.measures,
            "notes": structure.notes,
            "voices": structure.voices,
            "has_lyrics": structure.has_lyrics,
            "quality_report": quality_report,
        },
    )


def _parse_structure(value: object) -> Structure | None:
    if value is None:
        return None
    if not isinstance(value, dict):
        raise ContractError("structure debe ser un objeto.")
    return Structure(
        parts=_optional_int(value.get("parts"), "structure.parts"),
        measures=_optional_int(value.get("measures"), "structure.measures"),
        notes=_optional_int(value.get("notes"), "structure.notes"),
        voices=_optional_int(value.get("voices"), "structure.voices"),
        has_lyrics=_optional_bool(value.get("has_lyrics"), "structure.has_lyrics"),
    )


def _parse_quality(value: object) -> Quality | None:
    if value is None:
        return None
    if not isinstance(value, dict):
        raise ContractError("quality debe ser un objeto.")
    level = value.get("level")
    if not isinstance(level, int) or isinstance(level, bool):
        raise ContractError("quality.level debe ser un entero.")
    if not 0 <= level <= _MAX_QUALITY_LEVEL:
        raise ContractError("quality.level está fuera de rango.")
    report = value.get("report", {})
    if not isinstance(report, dict):
        raise ContractError("quality.report debe ser un objeto.")
    parsed_report: dict[str, float] = {}
    for key, raw in report.items():
        if not isinstance(key, str) or isinstance(raw, bool):
            raise ContractError("quality.report contiene valores inválidos.")
        try:
            score = float(raw)
        except (TypeError, ValueError) as exc:
            raise ContractError("quality.report contiene valores inválidos.") from exc
        if not 0.0 <= score <= 1.0:
            raise ContractError("quality.report contiene puntuaciones fuera de [0, 1].")
        parsed_report[key] = score
    return Quality(level=level, report=parsed_report)


def _parse_diagnostics(value: object) -> Diagnostics | None:
    if value is None:
        return None
    if not isinstance(value, dict):
        raise ContractError("diagnostics debe ser un objeto.")
    return Diagnostics(
        errors=_string_list(value.get("errors"), "diagnostics.errors"),
        warnings=_string_list(value.get("warnings"), "diagnostics.warnings"),
    )


def _optional_str(value: object, name: str) -> str | None:
    if value is None:
        return None
    if not isinstance(value, str):
        raise ContractError(f"{name} debe ser texto.")
    return value


def _optional_int(value: object, name: str) -> int | None:
    if value is None:
        return None
    if not isinstance(value, int) or isinstance(value, bool):
        raise ContractError(f"{name} debe ser un entero.")
    return value


def _optional_bool(value: object, name: str) -> bool | None:
    if value is None:
        return None
    if not isinstance(value, bool):
        raise ContractError(f"{name} debe ser booleano.")
    return value


def _string_list(value: object, name: str) -> list[str]:
    if value is None:
        return []
    if not isinstance(value, list) or not all(isinstance(item, str) for item in value):
        raise ContractError(f"{name} debe ser una lista de textos.")
    return list(value)


def _coerce_int(value: object) -> int | None:
    return value if isinstance(value, int) and not isinstance(value, bool) else None


def _coerce_bool(value: object) -> bool | None:
    return value if isinstance(value, bool) else None


def _coerce_str_list(value: object) -> list[str]:
    if not isinstance(value, (list, tuple)):
        return []
    return [str(item) for item in value]


def is_readable_contract(contract: ScoreContract) -> bool:
    return contract.quality is not None and contract.quality.level > _UNREADABLE_LEVEL
