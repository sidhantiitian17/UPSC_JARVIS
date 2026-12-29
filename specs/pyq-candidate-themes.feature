Feature: Retrospective candidate themes
  Recurrence of accepted tags in the local owner-keyed Prelims GS-I sample. A hypothesis to check,
  never a prediction of the next paper.

  Scenario: Reviewed micro-themes keep the micro-theme level
    Given the loaded ontology has a reviewed micro-theme
    Then candidate themes group accepted tags by reviewed micro-theme

  Scenario: Topic level when no micro-theme is reviewed
    Given an intact loaded ontology with no reviewed micro-theme
    When the owner checks local recurrence
    Then accepted tags group by their topic, or their subject when there is no topic
    And the report says it is at topic level and that topic meaning is not reviewed
    And the wording calls each result a hypothesis, never a prediction

  Scenario: Distractor terms and a qualitative band, never a probability
    Given recurring themes in the local owner-keyed sample
    Then each theme carries a qualitative recurrence band with no probability or score number
    And recurring terms are mined only from the wrong options, never the owner-keyed answer
    And no term or theme is labelled verified

  Scenario: Ephemeral hypothesis with template fallback
    When the owner drafts a hypothesis for one recurring theme
    Then an AI draft is used only when it stays a hypothesis with no probability or verified claim
    And otherwise a deterministic template hypothesis is shown with the reason
    And the hypothesis is not saved anywhere
