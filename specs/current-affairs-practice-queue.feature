Feature: Find saved headlines with linked local passage practice for an IST date
  Scenario: Owner loads a date's linked metadata
    Given saved headlines and owner-confirmed local passage links
    When the owner explicitly loads the date
    Then only linked headline metadata with exact bounded counts appears
    And missing or unsupported linked targets are counted separately
    And no file bytes, excerpt, path, training credit, model or schedule is opened or created
  Scenario: Owner picks one saved exercise
    When the owner selects a linked headline and explicitly practices
    Then the existing exact file and passage proof runs before any question is presented
