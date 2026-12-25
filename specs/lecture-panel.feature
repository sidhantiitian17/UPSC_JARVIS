Feature: Lecture desk
  Scenario: Gate YouTube before playback
    When I approve a channel or playlist and check a lecture
    Then only a positive UPSC classification unlocks that video

  Scenario: Study a lecture
    When I link a syllabus node and play a lecture
    Then watched time accumulates separately from verified minutes
    And I can ask about available transcript text and export timestamped notes to Obsidian

  Scenario: Manual Web Assist
    When I copy a prompt and personally paste and send it in a supported chat
    Then Capture imports the latest assistant response without sending anything

  Scenario: Control lecture history
    Given a watched lecture with a syllabus link
    When I back up my study data
    Then its link and watched seconds survive restore but source approvals stay on this device
    And deleting study history clears the live lecture log

  Scenario: Capture mixed reply content
    Given a visible assistant paragraph followed by a table and a closing line
    When I press Capture
    Then the Markdown includes the paragraph, table headers and cells, and closing line in order
