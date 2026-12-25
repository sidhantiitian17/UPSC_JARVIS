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
