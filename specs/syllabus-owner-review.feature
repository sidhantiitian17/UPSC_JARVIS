Feature: The owner reviews syllabus nodes and sets page targets
  Topic planning and approvals need nodes the owner has checked, and coverage needs page targets.
  The app never reviews anything itself. Owner choices are kept apart from the syllabus files.

  Scenario: Nothing is reviewed by default
    When the shipped syllabus is loaded for the first time
    Then no node is reviewed and no node has a target

  Scenario: Mark one node as reviewed
    Given the owner opened a draft node and saw its exact wording
    When the owner marks it reviewed
    Then only that node is reviewed and its effective source is "owner"
    And the syllabus file on disk is unchanged

  Scenario: Mark a whole branch only after seeing the list
    When the owner chooses the whole branch
    Then every node that would be marked is listed with its wording
    And exactly the listed nodes are marked when the owner confirms

  Scenario: Undo a review
    Given nodes the owner marked as reviewed
    When the owner undoes the review
    Then the nodes return to the source and review state of the file
    And their page targets stay

  Scenario: Set and clear target pages
    When the owner sets target pages on a node
    Then coverage can show a percentage for it
    And clearing the target removes the percentage

  Scenario: Choices survive a reload and an update of the files
    Given the owner reviewed a node and set a target
    When the syllabus files are loaded again
    Then both choices still apply

  Scenario: A choice lapses visibly when a node is reworded
    Given a reviewed node whose title changes in the files
    When the syllabus is loaded again
    Then the node is unreviewed and has no target
    And the lapsed choice is listed with the old and the new wording until the owner removes it

  Scenario: A stale screen cannot review something the owner did not see
    Given the active syllabus changed after the list was shown
    When the owner confirms the old list
    Then nothing is saved and the owner is asked to look again

  Scenario: A failed save changes nothing
    When the syllabus files are invalid while the owner confirms
    Then no choice is saved and the active syllabus stays as it was

  Scenario: The owner is told what a review affects
    When the list is shown
    Then it says how many saved approvals, references and topic schedules will need confirming again

  Scenario: Sociology review progress is shown per paper with a next subject chunk
    Given the Sociology Paper I and Paper II ontology is loaded and nothing is reviewed
    When the owner opens the syllabus screen
    Then each Sociology paper shows its own reviewed and total counts
    And each paper names its first subject that still has unreviewed items, with that subject's counts
    And opening that subject chunk marks nothing by itself

  Scenario: The next Sociology subject moves on only after the owner reviews a chunk
    Given the owner reviewed every item under the first Sociology subject
    When the owner looks at the Sociology review progress again
    Then that paper counts the subject as fully reviewed
    And the next subject chunk is the following subject with unreviewed items
    And the other Sociology paper is unchanged
