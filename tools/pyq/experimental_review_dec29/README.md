# Experimental review helpers

Source-only checkpoint, deliberately disconnected from the app's scoring and import paths. `footer_guard.py` proposes a narrower crop only when independently replayed raster metadata is exact and no continuation is present. It does not itself authenticate the raster or OCR. `evidence_ranker.py` ranks bounded English lexical overlap for manual review and abstains on unsupported input; scores are not calibrated relevance, question answers, or verification. No model, data, output, source files, key, network access or stored study text is included. No migrations or owner state changes.

Run from the repository root: `python -m unittest discover -s tools/pyq/experimental_review_dec29 -v` (10 fictional tests passed on Linux). Actual corpus accuracy, UI integration and Windows execution remain unverified. Do not enable automatic acceptance.
