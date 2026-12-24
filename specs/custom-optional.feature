Feature: Use a custom optional subject
  The owner can load another optional's tree, use it, and go back.

  Scenario: Save a previewed document
    Given a document that passed the preview
    When the owner saves it
    Then it is kept as a version but is not in use yet
    And a document other than the previewed one is refused

  Scenario: Use a saved version
    When the owner chooses to use it
    Then its nodes join the active syllabus as unreviewed owner text
    And they stay after a reload or restart
    And the shipped nodes are unchanged

  Scenario: Go back to the earlier state
    When the owner rolls back
    Then the version used before, or no custom optional, is active again
    And topics with study links are kept but are not active

  Scenario: Replace the version in use
    Given a custom optional in use
    When the owner previews a changed document
    Then the preview says how many current topics it drops

  Scenario: A damaged version never breaks the syllabus
    Given the stored version in use was altered
    When the syllabus loads
    Then the shipped nodes load without it and the damage is reported

  Scenario: Versions are limited and removable
    Then at most 5 versions are kept
    And a version in use, or still needed by study records, cannot be removed
