Feature: A complete local study-day rehearsal on an isolated profile
  This is a deterministic sidecar/SQLite integration fixture, not educational or real-user acceptance.
  The test generates its own fictional PDF, uses a controlled elapsed-time fixture,
  and stages one synthetic PYQ prompt. It neither fetches official papers nor contacts a model.
  Scenario: Plan, read, recall, practice PYQ, write Mains, revise and reopen the same profile
    Given an empty local database and a fictional local book
    When the exact plan preview is explicitly committed
    And a reading session ends at the local passage boundary
    Then the offline recall gate derives checked questions from that book
    And first-response answers produce one final receipt and eligible Review cards
    When an explicitly reviewed synthetic PYQ is answered incorrectly
    And the mistake enters Review exactly once
    And a manual fictional Mains draft is saved, submitted, and self-reviewed
    And the Review answer receipt is explicitly rated
    Then reopening the same profile preserves all those identities, counts and exact receipts
    And replaying historical actions neither creates extra review records nor awards new XP.

  Native acceptance checklist (separate installed/source Electron test, not proved by TestClient):
    Given a fresh throwaway Windows profile and the same synthetic fixture, with no credentials
    When Today Make plan / Commit to this plan, Study PDF reader start/end bookmarks,
    recall modal, PYQ practice and mistake handoff, Mains draft/submit and Review answer/rate
    are performed using actual UI and authenticated preload bridge on the same profile
    And Electron is closed and relaunched on the same profile
    Then each receipt and schedule is still visible, the old mutation tokens fail closed,
    no spinner remains, and the native package version and exact executable digest are recorded.
    Borrow selectors and life-cycle handling from launch-smoke.mjs and study-log-smoke.mjs;
    do not reuse the original corpus import step or touch the owner profile.
