Feature: Navigate a syllabus branch as a mind map
  The learner can inspect the exact local ontology without claiming mastery.
  This is an interactive branch view, not an AI-created concept or evidence graph.

  Scenario: Follow source-defined edges on the selected branch
    Given a local syllabus with paper, subject and topic nodes
    When I open a paper's mind map and select a child subject
    Then the map shows the active subject and its real child topics
    And I can use the breadcrumb to go back to the paper
    And I can close the map without changing the original syllabus tree or study state

  Scenario: Inspect an unreviewed leaf without coverage evidence
    Given a draft topic without verified evidence
    When I open its mind map
    Then its draft label remains visible and no children are invented
    And unavailable progress is not shown as a measured zero or as mastery

  Scenario: Reload a branch that was removed
    Given I have opened a subject in the mind map
    When the syllabus reload removes that subject
    Then the app returns to the current tree instead of showing stale children
    And keyboard focus moves to the syllabus heading if the original opener was removed
