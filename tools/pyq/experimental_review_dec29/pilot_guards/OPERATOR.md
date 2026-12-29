# Pilot scheduling prototype

Use a single operator and a private root on a trustworthy local filesystem;
this module does not sandbox the filesystem or authenticate input manifests.
It does not start jobs, query GPUs, allocate memory, or import data.

Pin each paper's exact source, manifest, runner and model receipt before any
processing. Independently verify every model asset listed in its receipt.
Use verify_files with the actual paths and expected digests. Do not supply
reference answers to OCR workers.

Create a unique paper/attempt journal. Call begin only after actual capacity
and exclusivity have been checked externally. Existing start without end
requires manual reconciliation. Never overwrite a partial or completed
attempt; a new attempt must have a new directory and a documented reason.

Write the runner output once as pilot-artifact. Verify its digest and
independently reconstruct structural or visual counts from the exact
artifact before finish. Thresholds are per stratum, never changed after an
attempt starts. A passing state only permits operator review; it does not
authorize a remainder, import, owner flag or production usage. No
human-verified labels are established by this scheduler.

Measured memory is external input to workers_for; it is not a detector.
Default sequential, and zero workers if another GPU job is active. Two
workers require explicit approval and actual measured capacity, including
per-device capacity, reserve, and external exclusivity. Do not treat
aggregate GPU memory as if it were fungible across devices.

Test with python -B -m unittest from this directory. All examples in tests
are fictional; no live GPU, real documents, import or production pipeline
has been tested.
