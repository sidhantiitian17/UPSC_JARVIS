Feature: Hindi controls for tag suggestions and timed single-question practice
  Scenario: Switching language never accepts a tag suggestion
    Given the owner has a saved tag suggestion with its original title
    When the interface switches to Hindi
    Then the tag title and identity stay unchanged
    And only an explicit acceptance control sends an acceptance

  Scenario: Switching the timed practice interface preserves the chosen answer
    Given an open timed question and explicitly selected choice and confidence
    When the language changes and the owner submits
    Then the original choice, question and source stay unchanged
    And only explicit submission records the attempt
    And the verdict and confidence label follow the chosen language
