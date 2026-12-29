Feature: Bouncer suggestions with owner confirmation (M6.10)
  Scenario: Obscure questions are suggested with reasons
    Given verified Prelims GS-I PYQs with recorded official papers
    When the owner opens the Bouncer set
    Then questions with skip signals are suggested with human-readable reasons
    And signals include no studied-book passage, prior skips, and date or extreme-word traps

  Scenario: Only the owner confirms a bouncer
    Given a suggested question
    When the owner has not confirmed it
    Then it is not in the Bouncer set and no label is saved
    When the owner confirms it
    Then it joins the Bouncer set and is not suggested again
