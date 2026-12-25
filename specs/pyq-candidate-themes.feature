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
