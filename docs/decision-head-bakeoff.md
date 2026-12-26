# Decision-head bake-off (WU-P00-009)

This offline tool compares fixed decisions against a local gold set. It can
execute the app's existing rule heads, or score locally recorded A (embeddings +
LR/kNN), B (SetFit), C (Laya) and D (LLM teacher) predictions. A is not the rule
comparator. A separate local runner fits contender A on supplied embeddings (see below).
Neither tool downloads models, contacts a provider, sends notes outside the
computer, or enables anything in JARVIS. No new model runtime
dependency is needed. The real bake-off requires authorized human-reviewed
data, real predictions, and a device measurement; synthetic fixtures establish
software behavior, not model quality, educational validity, or Windows speed.

## Run it locally

From the repository root, use the existing sidecar Python environment for
the real offline rule adapter:

    PYTHONPATH=tools/brain/src:apps/sidecar/src \
      apps/sidecar/.venv/bin/python -m brain.bakeoff_cli /private/gold.json

On Windows PowerShell:

    $env:PYTHONPATH = 'tools/brain/src;apps/sidecar/src'
    apps/sidecar/.venv/Scripts/python.exe -m brain.bakeoff_cli C:\private\gold.json

To score precomputed receipts without importing the sidecar, select the
tools/brain Python environment and pass no-rules:

    PYTHONPATH=tools/brain/src python -m brain.bakeoff_cli /private/gold.json \
      --no-rules --receipt /private/a.json --receipt /private/c.json \
      --owner-device-id owner-pc

The output is JSON with aggregate scores, fixed class support, the gold and
run digests, and reasons for withholding any recommendation. It excludes
question text, individual labels/predictions, file paths, reviewer IDs,
machine IDs and model IDs. Keep the inputs local; do not commit them.
Redirect the aggregate output only if you want to save it. Review small
aggregate groups before sharing outside the project.

## Private input contract (strict JSON, schema version 1)

A manifest has exactly schema_version, evidence_kind and items. The
evidence kind is synthetic or human_verified. An item has:

- item_id: random non-semantic opaque lowercase identifier, reused across heads
  only for the same underlying question, split, paper group and source.
  Do not encode labels or heuristics in IDs or allowed question fields.
- group_id: opaque canonical group for a paper or source family. Versions,
  excerpted duplicates and translations of the same underlying set belong
  together. Do not invent different groups just to fill class support.
- source_fingerprint: lowercase SHA-256 of the authorized source bytes.
- split: train, dev or test. At least one test item is required.
- head and gold_label: see the fixed roster in gold_manifest.py.
- reviewer_ids: list of opaque local reviewer aliases. Required for human
  test/dev rows; synthetic rows must not claim reviewers. This is a
  declaration, not independent review or proof of permission.
- inputs: actual question prompt, optionally topic, quote and answer.
  Grounding requires a quote and an answer. Syllabus classification
  excludes supplied topics to prevent leaking the answer into the input.

Freeze the evidence and split before running comparisons. Group, source,
normalized question and normalized cited passage cannot cross splits.
Identical examples cannot count twice within a head. Fingerprinting catches
exact and simple normalized repeats, not paraphrases or undisclosed
pretraining overlap. Keep held-out labels blind to every prediction runner;
fit candidates only on train, and do not use test to tune or choose thresholds.
Pilot integration is explicitly six-subject classification, binary contextual
support (the current rule is only a literal-match heuristic), 0–4 relevance,
first directive and extreme-modifier flags. It is not a full syllabus-node,
multilingual directive or multi-trap benchmark.

## Contender receipts and decision rule

Run the base command to pin the gold digest. An externally recorded receipt
has exactly these fields:

- schema_version: 1; contender: A, B, C or D; model_id and model_revision:
  opaque IDs for the frozen model/configuration.
- gold_digest: exact report digest; fit_scope: manifest_train_only,
  zero_shot or unknown. Imported provenance is externally attested, not
  automatically verified.
- predictions: every held-out (head, item_id) once and nothing else.
  predicted_class is a fixed class or null for explicit abstention; confidence
  is null or a number from 0 to 1, and must be null when abstaining.
- resources: optional list, one measurement per evaluated head.
  Each record contains head, mode (batch for syllabus/relevance, interactive
  otherwise), platform (windows/linux/macos/other), execution (cpu/gpu/mixed),
  device_id, protocol_digest (same SHA-256-fingerprinted measurement protocol
  on both runs), samples, p95_ms, max_ms, throughput_per_second, peak_ram_bytes,
  disk_bytes, training_seconds and llm_calls. Interactive records require
  p95/max, batch requires throughput. Absent optional timings are null.

Accuracy and fixed-class macro-F1 use all held-out rows; abstentions count as
misses. Ten-bin ECE is on answered rows, reported only if all their confidences
are available; coverage is always adjacent to it. Missing predictions are
not abstentions. D reports teacher versus human label agreement only when
human evidence is supplied; a synthetic D report is fixture agreement only.

For review eligibility, both A and C need the same declared training,
development and held-out manifest. The prospective minimum is 300 test items
per head, at least 10 distinct test evidence groups and at least five items
per class; aliases with shared group, source, question or passage are counted
together. Train and dev must contain every fixed class. These engineering
support floors are safeguards, not a statistical validation or a claim
that educational accuracy generalizes. Human labels are declared, not
independently verified. Candidates also require full prediction and
confidence coverage, paired measurements on the named owner's Windows CPU,
and a head gain of at least 0.03 macro-F1 or equal F1 with baseline ECE
strictly above zero and C's ECE at most half. An interactive run above 300 ms
max or above 2 GB RAM fails the budget; a batch run has a throughput report
instead of a per-call deadline (the RAM budget still applies). Three eligible
heads and the complete A/B/C/D roster are needed for a service recommendation. Neither eligibility nor
successful tests authorize model activation.

## Contender A runner and blind inputs

The explicit offline A runner trains a cosine k-nearest-neighbor classifier on
precomputed, owner-supplied vectors. No embedding downloads or inference
provider calls occur in this runner. For each evaluated head, fit neighbours
only on train, choose k from {1, 3, 5} by dev macro-F1 and dev multiclass
log loss, tune the smoothed vote temperature from {1, 0.5, 2} on dev, then
predict test once with the frozen choices. Ties use deterministic order. All
fixed classes must appear in both train and dev; absent classes are an error.
The reference runner refuses oversized compute or vector inputs.

Export an explicit private label-free file for each split; the default is
test. Share the test export with a blind runner only if the underlying source
authorizes that sharing. Never send the gold manifest to a prediction runner.
The output contains passages and candidate answers as model *inputs* where
applicable, but not decision labels or reviewer/source-group metadata. The same projection
is enforced for duplicate detection, the rule comparator, and the vector
input digest: grounding receives prompt+quote+answer, relevance receives
prompt+topic, and syllabus/directive/trap receive only prompt. Other fields
remain in the private audit manifest but never reach the model or input hash.
This prevents one accidental feature leak, not cryptographic blindness;
users must still remove any hidden labels embedded in permitted input fields.

    PYTHONPATH=tools/brain/src python -m brain.blind_inputs /private/gold.json \
      --split test --out /private/test-inputs.json

Repeat for train and dev to obtain the inputs for the same local embedding
model. Embed the exact object consisting of each exported head and inputs,
using a pinned encoder/preprocessor and no label fields. Build a local vector
manifest with schema_version 1, gold_digest from the export,
embedding_model_id (opaque alias), embedding_revision (SHA-256 pin),
embedding_fit_scope (frozen_before_split, manifest_train_only, or unknown),
input_encoding (decision-input-v2), dimension, and embeddings. The embeddings
list contains exactly one record for each (head, item_id) across all three
splits, with its input_digest copied from that export and numeric vector.
Embedding identity, fitting scope and use of the correct input are supplied
attestations, not authenticated training evidence. If embedding fit scope is
unknown, resulting A fit scope is unknown and cannot support model adoption. Old decision-input-v1 vector
manifests must be regenerated because that encoding included irrelevant fields.

Run A and then score its private receipt:

    PYTHONPATH=tools/brain/src python -m brain.contender_a /private/gold.json \
      /private/vectors.json --out /private/a.json
    PYTHONPATH=tools/brain/src python -m brain.bakeoff_cli /private/gold.json \
      --no-rules --receipt /private/a.json

Use the same PowerShell PYTHONPATH convention above on Windows. Output files
must not exist (no overwrites), are created with owner-only permissions on
POSIX, and should be kept in an owner-controlled directory on Windows. The
console shows only hashes and aggregate tuning/row counts. The A receipt
includes opaque held-out item IDs, class predictions and confidence; keep it
private along with vector and blind input files.

The A fitted revision binds the algorithm, embedding identity and train/dev
input/vector/label hashes with selected k and temperature; it deliberately
excludes all test inputs, vectors and labels. The complete embedding-manifest
digest, gold digest and prediction roster bind the held-out inference run
separately. Do not tune embeddings based on held-out labels or tune after
scoring. Synthetic vector canaries demonstrate the mechanics only: they are
not independent evidence of embedding quality or of UPSC performance. A
resource measurement is not produced automatically; its empty evidence list
prevents any adoption recommendation until paired owner-device measurements
have been recorded.
