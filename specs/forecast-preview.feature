Feature: Read-only UPSC forecast and practice paper preview
  Candidate topics are study leads, not probabilities of what UPSC will ask.
  Generated practice is distinct from official PYQs and cannot be scored.

  Scenario: Local coverage gaps are visible
    Given a partial source audit with unknown and unprocessed records
    When the forecast preview is rendered
    Then each source retains its coverage status and audited denominator
    And a missing source is not shown as evidence that a topic is unlikely

  Scenario: Candidate topics show dated evidence and historical limits
    Given topic signals and rolling holdout results for the selected paper
    Then dated PYQ, NCERT, standard-book and current-affairs references show their provenance
    And only references available before the cutoff contribute to the visible candidate list
    And historical top-k outcomes are shown with their denominators, not as future odds
    And foregone folds show a reason for abstention

  Scenario: A paper preview exposes shortages and novelty limits
    Given a selected UPSC paper scope, a structural blueprint and a short generated bank
    Then section requirements and shortages, including Mains choice groups, remain visible
    And the preview states whether past-set history was available
    And there are no user scores, answer keys, save actions or scoring controls for generated items

  Scenario: The same preview is localized and read-only
    Given injected preview data for Hindi or English
    Then authored interface copy uses the selected language
    And the panel neither writes study data nor starts a network or model request

  Scenario: Review-only NCERT bridge preserves question coverage states
    Given a source-bound complete 100-slot lexical review receipt
    When the receipt is projected into the review-only bridge
    Then every exact question locator retains its distinct review status
    And unprocessed slots do not count as searched no-hits
    And no candidate or no-hit creates a verified label
