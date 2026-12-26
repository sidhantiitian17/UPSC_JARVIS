"""The committed OpenAPI file (source of the TypeScript client types) must match the live app."""

import json
from pathlib import Path

from jarvis.app import create_app

SNAPSHOT = Path(__file__).resolve().parents[3] / "packages" / "shared" / "openapi.json"


def test_committed_openapi_matches_app():
    assert SNAPSHOT.exists(), "run `pnpm --filter @jarvis/shared gen:api`"
    live = create_app("x" * 32).openapi()
    assert json.loads(SNAPSHOT.read_text(encoding="utf-8")) == json.loads(json.dumps(live)), (
        "openapi.json is stale: run `pnpm --filter @jarvis/shared gen:api`"
    )


def test_searchable_pdf_documents_binary_media_type():
    spec = create_app("x" * 32).openapi()
    operation = spec["paths"]["/library/documents/{doc_id}/ocr/searchable-pdf"]["get"]
    content = operation["responses"]["200"]["content"]
    assert content == {
        "application/pdf": {"schema": {"type": "string", "format": "binary"}}
    }

def test_annotation_response_schemas_keep_library_contract_distinct():
    spec = create_app("x" * 32).openapi()
    schemas = spec["components"]["schemas"]
    library = schemas["AnnotationOut"]
    topper = schemas["TopperAnnotationOut"]
    assert set(library["properties"]) == {
        "document_id", "book_sha256", "chunk_id", "page", "ordinal", "char_start",
        "char_end", "quote", "source_digest", "id", "version", "note", "created_at", "updated_at",
    }
    assert set(topper["properties"]) == {"copy_id", "attempt_id", "annotation", "updated_at"}
    lib_path = "/library/documents/{doc_id}/chunks/{chunk_id}/annotation"
    top_path = "/mains/topper-copies/{copy_id}/annotation"
    assert spec["paths"][lib_path]["put"]["responses"]["200"]["content"]["application/json"]["schema"] == {
        "$ref": "#/components/schemas/AnnotationOut"
    }
    assert spec["paths"][top_path]["put"]["responses"]["200"]["content"]["application/json"]["schema"] == {
        "$ref": "#/components/schemas/TopperAnnotationOut"
    }
