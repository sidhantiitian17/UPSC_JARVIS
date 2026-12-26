Feature: A topper's answer method as the owner's own checklist
  A strategy video says how one person writes an answer. The owner pastes its text, keeps the steps that make
  sense, and ticks them on their own submitted answers. One person's method, not a UPSC rule. Works without AI.

  # Where the text comes from
  Scenario: The app never fetches a video or its captions
    Then the text is typed or pasted by the owner
    Or it is the transcript the owner opened in the Focus Browser, read only when they press the button
    And no request goes to YouTube

  Scenario: The pasted text is not kept
    When steps are proposed from a pasted text
    Then nothing is stored
    And a saved method holds only its title, source, link and steps
    And a step keeps at most one quote of 200 characters and its time in the video

  # Proposing steps
  Scenario: Steps without AI
    Given a text with numbered or bulleted lines, or words such as "step 2", "pehle", "phir" and "uske baad"
    When the owner asks for steps
    Then those lines are proposed as steps in their own words, at most 12
    And each has the time stamp that stands before it, if the text has any
    And text without such lines gives no steps, and the owner writes their own

  Scenario: Steps with AI
    Given study AI is allowed and the owner asks it to read the text
    Then at most 12 actions that can be checked on a written answer are proposed
    And a step is dropped when its quote is not exactly in the text, when it promises marks, holds a web address
      or repeats another step
    And the owner is told how many were dropped, and when the AI did not read the whole text
    And time stamps are found by code, not by the AI

  Scenario: The AI cannot answer
    Given study AI is off, or no model that is allowed now answers
    Then the steps found without AI are shown with the reason

  Scenario: Instructions inside the text are only text
    Given the text says to ignore the rules and promise full marks
    Then the text is sent as data and no such step is proposed

  # Keeping a method
  Scenario: Only what the owner keeps is saved
    Given proposed steps
    Then none is kept until the owner keeps it
    And the owner can change the words, change the order, add a step and leave one out
    And a step proposed by AI stays marked as such

  Scenario: Changing a method
    When the owner changes or deletes a method
    Then ticks of steps that stay are kept
    And ticks of a removed step or method go with it

  # Applying it
  Scenario: Ticking steps on an own answer
    Given a saved method and a submitted Mains answer or a saved essay
    When the owner ticks each step as done, partly or missed
    Then the ticks are still there after a restart
    And the answer and the steps are shown side by side with "4 of 7 steps ticked by you"
    And no marks, score or percentage is shown

  Scenario: A draft cannot be used
    Given an answer that is still being written
    Then a method cannot be applied to it

  Scenario: AI points at the words that meet a step
    When the owner asks AI to look for the steps in the answer
    Then each step is shown as found, partly found or not found, with exact words of the answer
    And found or partly found without exact words becomes "AI could not show where"
    And the owner's own ticks do not change

  Scenario: Which step is missed most often
    Given ticks on at least 3 answers with one method
    Then the step ticked missed most often in the last 5 answers is named with its count
    And with fewer answers, or no step missed twice, nothing is claimed

  # Private data
  Scenario: Deleting
    When a Mains answer, a saved essay or all Mains practice is deleted
    Then its ticks go with it and the methods stay
    When "Answer methods" is deleted in the privacy panel
    Then all methods and ticks are removed
    And methods and ticks are part of a study backup
