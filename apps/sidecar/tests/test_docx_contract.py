import hashlib
import io
import json
import zipfile

import pytest

from jarvis.library.docx_contract import ContractError, convert_docx

W = "http://schemas.openxmlformats.org/wordprocessingml/2006/main"
P = "http://schemas.openxmlformats.org/package/2006/relationships"
CT = "http://schemas.openxmlformats.org/package/2006/content-types"
DOC = "http://schemas.openxmlformats.org/officeDocument/2006/relationships/officeDocument"
PIN = "b" * 64
SEGMENTS = [{"ordinal": 1, "text": "First paragraph."}, {"ordinal": 3, "text": "नमस्ते world."}]


def docx(body=None, extra=None, root_rels=None):
    buf = io.BytesIO()
    with zipfile.ZipFile(buf, "w", compression=zipfile.ZIP_DEFLATED) as z:
        z.writestr(
            "[Content_Types].xml",
            f'<Types xmlns="{CT}">'
            '<Default Extension="rels" '
            'ContentType="application/vnd.openxmlformats-package.relationships+xml"/>'
            '<Default Extension="xml" ContentType="application/xml"/>'
            '<Override PartName="/word/document.xml" '
            'ContentType="application/vnd.openxmlformats-officedocument.wordprocessingml.document.main+xml"/>'
            "</Types>",
        )
        z.writestr(
            "_rels/.rels",
            root_rels
            or (
                f'<Relationships xmlns="{P}"><Relationship Id="rId1" Type="{DOC}" '
                'Target="word/document.xml"/></Relationships>'
            ),
        )
        z.writestr(
            "word/document.xml",
            f'<w:document xmlns:w="{W}"><w:body>'
            + (
                body
                if body is not None
                else (
                    "<w:p><w:r><w:t>First </w:t></w:r><w:r><w:t>paragraph.</w:t></w:r></w:p>"
                    "<w:p/><w:p><w:r><w:t>नमस्ते world.</w:t></w:r></w:p>"
                )
            )
            + "</w:body></w:document>",
        )
        for name, value in (extra or {}).items():
            z.writestr(name, value)
    return buf.getvalue()


def run(data, output=None, **kwargs):
    sha = hashlib.sha256(data).hexdigest()
    return convert_docx(
        data,
        owner_authorized=kwargs.pop("owner_authorized", True),
        expected_source_sha256=kwargs.pop("expected_source_sha256", sha),
        converter_sha256=PIN,
        runner=lambda _: json.dumps(SEGMENTS if output is None else output).encode(),
        **kwargs,
    )


def test_exact_text_and_ordinals_fixture_only():
    data = docx()
    result = run(data)
    assert result["source_sha256"] == hashlib.sha256(data).hexdigest()
    assert result["converter_sha256"] == PIN
    assert result["segments"] == SEGMENTS
    assert result["segment_sha256"] == run(data)["segment_sha256"]
    assert result["provenance"] == "provisional-docx-paragraph-fixture"


@pytest.mark.parametrize(
    "output",
    [
        [{"ordinal": 1, "text": "Changed claim"}, SEGMENTS[1]],
        [SEGMENTS[0], {**SEGMENTS[1], "ordinal": 2}],
        [SEGMENTS[0], SEGMENTS[0]],
        [{**SEGMENTS[0], "page": 4}, SEGMENTS[1]],
        [SEGMENTS[1], SEGMENTS[0]],
    ],
)
def test_mismatch_never_produces_provenance(output):
    with pytest.raises(ContractError):
        run(docx(), output)


def test_consent_digest_and_runtime_unavailable():
    data = docx()
    with pytest.raises(ContractError):
        run(data, owner_authorized=False)
    with pytest.raises(ContractError):
        run(data, expected_source_sha256="0" * 64)
    with pytest.raises(ContractError):
        convert_docx(data, owner_authorized=True, expected_source_sha256=hashlib.sha256(data).hexdigest())


@pytest.mark.parametrize(
    "data",
    [
        b"not zip",
        docx(extra={"word/embeddings/object.bin": b"embedded"}),
        docx(extra={"word/settings.xml": f'<w:settings xmlns:w="{W}"><w:documentProtection/></w:settings>'}),
        docx(
            root_rels=(
                f'<Relationships xmlns="{P}"><Relationship Id="rId1" Type="{DOC}" '
                'Target="https://example.invalid" TargetMode="External"/></Relationships>'
            )
        ),
        docx(body="<w:tbl/>"),
        docx(body="<w:p><w:r><w:instrText>dynamic field</w:instrText></w:r></w:p>"),
        docx(body="<w:p><w:r><w:t>" + "x" * 900_000 + "</w:t></w:r></w:p>"),
    ],
)
def test_reject_unsupported_archive_before_runner(data):
    invoked = False

    def runner(_):
        nonlocal invoked
        invoked = True
        return b"[]"

    with pytest.raises(ContractError):
        convert_docx(
            data,
            owner_authorized=True,
            expected_source_sha256=hashlib.sha256(data).hexdigest(),
            converter_sha256=PIN,
            runner=runner,
        )
    assert not invoked


def test_duplicate_json_keys_rejected():
    data = docx()
    with pytest.raises(ContractError):
        convert_docx(
            data,
            owner_authorized=True,
            expected_source_sha256=hashlib.sha256(data).hexdigest(),
            converter_sha256=PIN,
            runner=lambda _: b'[{"ordinal":1,"ordinal":3,"text":"bad"}]',
        )


def test_runner_failure_is_sanitized():
    data = docx()

    def runner(_):
        raise ContractError("PRIVATE SOURCE")

    with pytest.raises(ContractError) as caught:
        convert_docx(
            data,
            owner_authorized=True,
            expected_source_sha256=hashlib.sha256(data).hexdigest(),
            converter_sha256=PIN,
            runner=runner,
        )
    assert "PRIVATE SOURCE" not in str(caught.value)
