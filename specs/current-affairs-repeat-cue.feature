Feature: Repeat finished local passage practice without scheduling a card
  Scenario: Repeat only the same live verified source exercise
    Given I checked answers against a saved headline's confirmed local PDF passages
    When I explicitly choose to repeat the same passage practice
    Then the same question set is revalidated and shown unanswered
    And no review card, rating, progress credit or schedule is added

  Scenario: Refuse a stale repeat
    Given I checked answers against an exact edition of linked local passages
    When the original link or edition has changed before I choose to repeat it
    Then repeat is pending and exposes neither the old answers nor replacement questions
