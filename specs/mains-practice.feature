Feature: Local timed Mains answer practice
  The owner supplies the prompt. The app does not invent a question bank, answer key or official score.

  Scenario Outline: Start a timed manual prompt
    Given the owner has a prompt to practise and no active draft
    When the owner starts a <marks>-mark attempt
    Then the owner sees a <seconds>-second timer and a <words>-word target
    And the attempt carries a snapshot of the local practice rubric
    And its source is labelled manual

    Examples:
      | marks | seconds | words |
      | 10    | 420     | 150   |
      | 15    | 660     | 250   |

  Scenario: Reopening restores the saved draft and original deadline
    Given the owner saves a draft before submission
    When the app restarts
    Then the same active attempt and draft are available without resetting the timer
    And a stale writer cannot overwrite the newest draft

  Scenario: The deadline records overrun without erasing the answer
    Given a timed draft
    When the owner submits a non-empty answer after its deadline
    Then the app stores the answer with late status and actual elapsed time
    And a repeated submission cannot overwrite it

  Scenario: Review is manual and bound to the attempt rubric
    Given a submitted practice answer and a newer rubric in the editor
    When the owner rates each criterion of the original attempt on the 0–4 scale
    Then the weighted practice score uses the original rubric
    And a missing or fabricated rating is rejected instead of auto-scored

  Scenario: The owner can delete a local attempt explicitly
    Given a saved practice attempt
    When the owner explicitly confirms its deletion
    Then the attempt and its answer are unavailable

  Scenario: A draft answer is saved without pressing Save
    Given a timed answer draft is open
    When the owner types and a few seconds pass
    Then the draft is saved on this PC
    And leaving the screen saves the latest text

  Scenario: Reviewed local answer photo transcription
    Given the learner selects up to three JPG or PNG pages
    When the learner puts the pages in order and requests local OCR
    Then only bounded rasterized pages reach the local OCR worker
    And the learner can discard the preview or review and correct the unsaved answer
    And the app neither uploads the original photos nor automatically submits the draft
