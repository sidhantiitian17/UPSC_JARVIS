"""Strict metadata-only validation; the ledger is not proof of current source bytes."""

from typing import Annotated, Literal

from pydantic import BaseModel, ConfigDict, Field

Hash = Annotated[str, Field(pattern=r"^[a-f0-9]{64}$")]
Positive = Annotated[int, Field(ge=1)]


class NcertRecoveryStoredRow(BaseModel):
    model_config = ConfigDict(extra="forbid", strict=True)
    question_id: str = Field(min_length=1, max_length=128)
    year: int = Field(ge=1979, le=2100)
    paper: Literal["gs-paper-1"]
    number: Positive
    status: Literal["suggested"]
    page: Positive
    chunk_id: Positive
    ordinal: int = Field(ge=0)
    source_digest: Hash


class NcertRecoveryStoredEntry(BaseModel):
    model_config = ConfigDict(extra="forbid", strict=True)
    document_id: Positive
    sha: Hash
    revision: Hash
    row: NcertRecoveryStoredRow


def validate_ledger(value: object) -> list[dict]:
    if not isinstance(value, list) or len(value) > 5000:
        raise ValueError("Invalid local tag ledger.")
    out = [NcertRecoveryStoredEntry.model_validate(entry).model_dump() for entry in value]
    if len({(entry["document_id"], entry["row"]["question_id"]) for entry in out}) != len(out):
        raise ValueError("Duplicate local tag ledger keys.")
    return out
