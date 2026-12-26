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
  # Amendment (M7.18 remainder, WU-P05-476): the scenarios above said a sketch is
  # never saved. That save behaviour now changes ONLY on an explicit learner
  # click, below. This change is pending owner confirmation; until confirmed,
  # saving stays opt-in per click, nothing auto-saves, and timed sketches
  # still cannot be saved. The editor is hand-rolled SVG (no Excalidraw:
  # CSP, bundle size and accessibility), storing scene nodes/edges/strokes.
  Scenario: Edit the scene beyond template labels
    Given a learner is in the diagram trainer outside review
    When the learner adds or removes a node, connects two nodes, drags a box or draws freehand strokes
    Then the accessible diagram reflects the edited scene
    And nothing is saved or sent until the learner explicitly saves
  Scenario: Explicitly save, load or delete one sketch per template
    Given a learner edited a diagram scene
    When the learner clicks Save sketch
    Then only that template's scene is stored locally with a revision check
    And Load saved sketch and Delete saved sketch act only on explicit clicks
    And a failed or stale save keeps the on-screen sketch and explains the failure
    And no answer, score, XP or AI request is created
