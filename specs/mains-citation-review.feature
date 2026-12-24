Feature: Owner review of an exact Mains citation
  Scenario: Manually assess a verified source
    Given a submitted immutable answer and a cited exact local PDF paragraph
    When the owner confirms a judgement and optional note for the current citation revision
    Then only that private annotation changes, never the submitted answer or its score
    And the judgement is visible only following exact local edition verification

  Scenario: Refuse stale or revoked evidence
    Given an earlier citation revision or a changed source or deleted citation or attempt
    When an annotation is saved
    Then it is refused without mutating any current annotation
    And an unresolved edition exposes no active judgement or private note

  Scenario: Local deletion
    Given a saved annotation
    When the citation, its attempt, Library privacy or Mains privacy is deleted
    Then no annotation remains in active storage
