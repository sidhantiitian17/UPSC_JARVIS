Feature: Full local Prelims practice exam
  Scenario: Start only an exact owner-reviewed edition and scoring scheme
    Given a pinned local booklet and an applied owner-confirmed answer key
    And the complete ordered roster of verified questions and comparison receipts
    When the owner previews a paper with explicit duration and exact marking fractions
    Then the preview exposes no question text or answer choices and creates no run
    And starting binds the preview to that exact paper, key, roster and marking scheme
    And incomplete, dropped, reported, or mixed-edition evidence cannot start
    And the app does not download anything or fill any gaps

  Scenario: Resume saved choices and settle the original clock
    Given the owner started a full practice paper
    When the desktop restarts
    Then the same run, choices and deadline can be resumed without showing the key
    And a stale concurrent choice edit cannot replace a newer one
    And choices at or after the deadline are refused
    And scoring is exact from saved choices, skipped questions count zero
    And duplicate finish requests return one stored practice receipt
    And the full score is withheld if any source, key, or question revision changed

  Scenario: Use real local mock history without making a marks prediction
    Given enough distinct same-paper, same-scheme finalized practice receipts
    When the owner compares two attempt counts
    Then the result shows exact hypothetical expected points and sample size
    And repeats of an edition, unknown keys, and unscored runs provide no evidence
    And there are no XP, Review, or ordinary practice mutations
    And study-history deletion removes the full exam runs

  Scenario: Open the full paper from the PYQ practice workspace
    Given the owner opens Full Prelims mock
    When the local preview cannot prove every question and key
    Then the reason is shown and Start is disabled
    And changing any setting requires a new preview
    But a saved run is loaded directly, with a separate finish confirmation
    And a late Study history erase makes an old preview invalid
