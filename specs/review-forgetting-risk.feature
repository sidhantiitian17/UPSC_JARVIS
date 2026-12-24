Feature: Inspect a read-only snapshot of FSRS retention estimates
  Scenario: Current eligible cards grouped by stored syllabus node
    Given active cards with verified review eligibility and prior FSRS state
    When the owner opens the forgetting-risk snapshot
    Then modeled retrieval estimates use the installed FSRS scheduler at one timestamp
    And counts below the scheduler target and currently due remain distinct
    And missing nodes and never-reviewed or invalid card states are explicitly unknown
    And no rating, prediction of syllabus mastery or study history changes occur
