Feature: Sociology thinker templates (M7.17 remainder)
  Titles come only from the owner-supplied syllabus ontology nodes.
  No seeded facts, quotes, attributions or scores are supplied, and
  nothing is labelled reviewed or official.

  Scenario: Paper I thinker templates are titles only
    Given the owner opens the Sociology answer scaffold for Paper I
    When the owner loads the thinker templates
    Then the six Sociological Thinkers syllabus titles are listed verbatim
    And each template offers only neutral writing-section prompts
    And every template is marked unreviewed with an owner-syllabus source

  Scenario: Paper II Indian-sociologist templates are titles only
    Given the owner opens the Sociology answer scaffold for Paper II
    When the owner loads the thinker templates
    Then the Indian-sociologist syllabus titles are listed verbatim
    And no draft-source thinker titles are included

  Scenario: A practice-rubric snapshot travels with the templates
    Given the owner has a practice rubric with its own weights
    When the owner loads the thinker templates
    Then a snapshot of that rubric revision and its weights is shown
    And later rubric edits do not change the snapshot already shown
    And it is labelled a practice snapshot, not an official marking scheme

  Scenario: Choosing a template only heads the owner's own notes
    Given the owner loaded templates and wrote scaffold notes
    When the owner chooses a template and consents to append
    Then only the template title and the owner's notes are appended
    And changing paper, template or notes clears the consent

  Scenario: An evaluation row that cannot be read is not found, not a crash
    Given an evaluation lookup with no readable row or attempt
    When the evaluator builds its work item
    Then it reports not found instead of failing with a type error
