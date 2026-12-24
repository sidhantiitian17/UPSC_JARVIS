Feature: Read-only locally synchronized study coach
  Scenario: One daily snapshot for all study surfaces
    Given a committed plan and local practice events
    When the study activity tool reads today's snapshot
    Then only date, event counts, committed-plan presence and a metric revision are returned
    And no title, question, essay, source text, personal preference or file path is returned
    And reading neither changes the database nor calls any model
  Scenario: No inferred mastery or hidden actions
    Given a skipped or legacy gate, an unscored PYQ and a Mains draft
    When reading the activity snapshot
    Then none are counted as a checked gate pass, scored PYQ or submitted Mains answer
    And the route requires the session bearer and offers no write method

  Scenario: Generic or exact topical commitment
    Given an owner-confirmed local topical schedule for one date
    Then daily context marks plan committed only for that exact date
    And a preview alone, expired date, corrupt record or removed plan does not count
    And no time, mastery, study counts or source content is inferred from the plan
