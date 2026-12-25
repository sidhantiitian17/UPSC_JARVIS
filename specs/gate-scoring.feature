Feature: Recall gate answering, scoring and consequences
  Answers are scored honestly: a gate below the pass mark never raises coverage,
  skipping has a cost, and every answer carries the owner's confidence tag.

  Scenario: Answering reveals the correct option, the explanation and the source
    Given a question in the gate
    When the owner answers with a confidence tag Green, Amber or Red
    Then the attempt stores the chosen option, correctness and tag
    And the reply shows the correct option, the explanation, the verbatim source quote and its page
    And answering the same question again returns the stored result without a second attempt

  Scenario: Finishing needs every question answered
    Given unanswered questions remain
    When the owner finishes the gate
    Then it is refused

  Scenario: Pass mark is 70 percent
    Given all questions are answered
    When retention is 70 percent or more
    Then the gate passes, the session is done and XP is proportional to verified retained minutes
    And below 70 percent it fails with zero XP

  Scenario: A failed gate gives targeted restudy advice
    Given a failed gate
    Then the result lists book name, page and paragraph of each wrongly answered source
    And correctly answered sources are not listed

  Scenario: Emergency skip has a cost
    Given the owner is at the recall gate
    When they choose emergency skip
    Then no pass, no XP and the session is skipped
    And the next gate built from tomorrow has double the questions, capped at 30
    And that penalty is used up by one gate

  Scenario: The gate waiting for the owner is found after a restart
    Given a session whose end bookmark is set but whose gate is not finished
    Then it is reported as awaiting its gate until the gate is finished or skipped

  Scenario: A restarted gate resumes at the first unanswered question
    Given I submitted one or more gate answers and restarted the app before finishing
    When I reopen the gate
    Then the service marks those exact questions completed without returning answer keys
    And I continue at the first unanswered question without changing the saved attempts

  Scenario: A restarted fully answered gate requires explicit scoring
    Given all gate answers were saved before the app restarted
    When I reopen the gate
    Then I can explicitly choose to score the saved answers
    And repeated finish requests do not add score, XP or FSRS entries

  Scenario: Only a full source-text check can earn credit
    Given a gate built exclusively from exact deterministic source spans
    When fewer than 10 active source-checked questions remain
    Then finishing is shown as practice only, even if all answers are correct
    And zero XP, coverage, streak credit and scored FSRS cards are awarded

  Scenario: Legacy answers are kept but old unchecked gates cannot earn new credit
    Given an unfinished old quiz has saved responses to unchecked questions
    When I reopen it after the upgrade
    Then those responses keep their original IDs and no new unchecked answer is graded
    And I can explicitly finish saved practice without any new reward or FSRS card
    And already finalized legacy results are unchanged and labelled as historical unchecked evidence

  Scenario: Unchecked historical questions never return as scored review
    Given old unchecked quiz questions exist in the bank or spaced-repetition cards
    Then they are not reused in a new scored gate, the due queue or direct card rating
    And the original saved rows and eligible official/owner-confirmed PYQ cards are preserved

  Scenario: One reported question is left out and the rest is rescored
    Given the scored question identities and their source evidence were frozen when the gate opened
    When the owner reports one of those questions while the gate is open
    Then that question leaves the gate and the pass mark applies to the remaining ones
    And a gate that opened with 10 questions stays a scored check with 9
    And the result says that one reported question was left out
    And skipping afterwards costs the same as skipping the unreported gate

  Scenario: Reporting an answer that was already shown cannot buy a pass
    Given the owner reports a question after its answer was saved
    Then the gate passes only if it passes both without that question and with that saved answer
    And when the saved answer holds back the pass, the result says so

  Scenario: The evidence denominator cannot be reduced any further
    Given the frozen scored set
    When a second question is reported, or deletion or stale evidence removes any scored member
    Then that entire score is practice-only even if the surviving subset exceeds the pass percentage
    And the application never silently replaces the set or awards XP, coverage or review cards

  Scenario: The scored key and complete question remain bound to what was shown
    Given an exact source-span cloze was saved with its prompt, options, key and chunk fingerprint
    When its key, options, explanation, source or saved fingerprint changes
    Then it cannot earn a scored result or become a rateable review card
    And saved historical receipts are not rewritten or retrospectively promoted
    And the fingerprint is a local consistency check, not authentication of an edited database

  Scenario: Confidence calibration uses only completed source-checked attempts
    Given completed source-text gates have frozen question membership
    And older unchecked, practice-only, unfinished or out-of-membership answers also exist
    When accuracy is broken down by confidence tag
    Then only saved responses in the completed checked membership enter the sample
    And their historical correct/incorrect outcomes are not recalculated
