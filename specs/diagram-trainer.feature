Feature: Offline diagram template trainer
  Scenario: Choose an original visual practice template
    Given the Mains Studio diagram trainer is closed
    When the learner opens it and selects flowchart, hub-and-spoke, comparison, or timeline
    Then the learner sees an accessible diagram, its purpose, and editable node labels
    And the diagram may be used as a mental sketch without entering any text
    And no answer, score, XP, AI request, or saved practice is created
  Scenario: Keep the sketch transient
    Given a learner edits a diagram label
    When the learner resets, changes template, closes the trainer or leaves Mains
    Then the private temporary labels are discarded rather than saved or copied elsewhere
  Scenario: Wide glyphs cannot overlap adjacent diagram nodes
    Given a short node label with unusually wide Unicode characters
    Then its visible glyphs remain clipped to the node's padded interior
    And its full value is available in the labelled input, accessible diagram name and tooltip
  Scenario: Start an optional fresh timed sketch
    Given a learner uses any of the four templates on Mains Studio
    When the learner chooses a 60, 90 or 120 second limit and starts a timed sketch
    Then the visible timer starts only after that click
    And the previous labels are cleared and the template cannot change during the attempt
    And labels are still editable only within the original character limit and before the deadline
  Scenario: Review the sketch when planning time ends
    Given a timed sketch is running
    When the learner finishes it or the monotonic deadline has passed
    Then the labels and elapsed practice time freeze for review
    And a short written self-check is shown without grading, credit or submission
    And a late edit after the deadline does not change the sketch
  Scenario: Leave or reset a timed sketch
    Given a timed sketch or review is open
    When the learner closes the trainer, navigates away or chooses a new sketch after review
    Then the timer is cancelled and the labels and review are discarded
    And nothing is sent to the app bridge or written into a saved attempt
