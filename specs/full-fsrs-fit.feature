Feature: Optional review scheduling from local history
  Scenario: The learner previews a full FSRS fit
    Given the local review history contains enough intact and diverse examples
    When a fit trained on earlier cards improves both scores on later cards
    Then show the retrospective scores and offer a separate confirmation
    And leave the existing card states and due dates intact

  Scenario: Evidence or consent is missing
    When history is insufficient or a preview receipt no longer matches
    Then refuse the proposed schedule and keep the current schedule

  Scenario: The learner changes their mind
    Given the learner confirmed an eligible proposal
    When the learner restores the prior schedule
    Then use the earlier eligible schedule or defaults for future reviews
    And do not rewrite past reviews or existing due dates
