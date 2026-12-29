# WU-P01-899: Crash report privacy

Status: ready-for-review (local focused checks only). Base: `2a899b07eea2a0789c6ac5e94ce06a181d8e059b`.

The merged crash-recovery feature (#65) promises reports free of study text, but its regex redaction cannot protect arbitrary unquoted messages and stack frames. Retain known screen/slot identifiers, standard error categories, timestamp and count; do not persist free text. Scrub legacy rows before exposing them and try to replace the local log with the scrubbed rows. A read-only or otherwise unwritable legacy file cannot be physically rewritten; list and export nevertheless return safe metadata. Previously manually exported reports are outside the app's control.

Specification: `specs/crash-report-privacy.feature`. First run on unchanged implementation: 2 new cases failed as expected, 3 existing passed. On the candidate: 8/8 focused cases passed (crash log, renderer boundary and Settings export). Changed-file ESLint and Prettier, Node typecheck and diff checks passed. No full Electron/Windows verification, and no human review or deployment.

Source ownership: open PR file inspection found no overlap with crash-log source/tests or this spec. The shared append-only activity log is changed by open #157, #70 and #43; this separate WU note avoids those files. Future slot identifiers require an allow-list review; unknown labels are retained only as the category `unknown`. Stack and message omission intentionally reduce diagnostic detail to protect study text.
