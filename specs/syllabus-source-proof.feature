Feature: Syllabus page evidence
  Scenario: Unknown official page stays unknown
    Given a syllabus node without an owner-reviewed, exact local PDF mapping
    Then show the official notice link and page not verified
  Scenario: Owner binds a passage
    Given an explicitly selected imported PDF paragraph and exact source digest
    When the owner confirms correspondence to the selected syllabus node
    Then save only the reference and reverify the source and node on read
    And neither coverage nor study credit nor official verification changes
