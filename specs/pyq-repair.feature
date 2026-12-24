Feature: Repair the Prelims corpus and take answers from an official key
  Questions the first parser could not read are cut again from the raw text already kept. Nothing is guessed:
  no word, option letter or answer is ever filled in.

  Scenario: A misread option letter is settled by its place
    Given a failed record whose options read "(a)", "(b)", "(c)" and "(ad)"
    When the record is cut again
    Then it has four options in order and its raw text is kept

  Scenario: Several questions stuck in one failed record are separated
    Given a failed record that holds questions 32 and 33 under the wrong number
    When the record is cut again
    Then questions 32 and 33 are separate records with their printed numbers
    And no line of the raw text is lost

  Scenario: Unclear text stays failed
    Given a failed record with an empty option, a missing option marker, a missing statement or two options alike
    When the record is cut again
    Then it stays failed with its raw text

  Scenario: A lost question number is held for the owner
    Given a question without a readable number between questions 40 and 42
    When it is cut again
    Then it is numbered 41 and flagged as numbered by position
    And no answer can be applied to it until the owner confirms the number

  Scenario: Repairing twice changes nothing
    When the repair runs on its own output
    Then the Markdown files are identical
    And questions that were already parsed are never touched
    And the report records the counts before and after

  Scenario: Likely faults are flagged
    Then OCR noise, duplicate options, merged questions, incomplete statement lists and missing passages are flagged
    And a question with duplicate options, merged text or an unconfirmed number cannot be verified or scored

  Scenario: Importing the repaired dataset keeps the owner's work
    Given an older import with failed records under wrong numbers
    When the repaired dataset is imported
    Then recovered questions appear and unused failed records that no longer exist are removed
    And a record with owner edits, tags or attempts is never removed

  Scenario: The repair queue shows one question at a time
    Given failed and flagged questions
    When the owner opens the repair queue
    Then the raw text and the original booklet page are shown beside the editor
    And saving marks the question reviewed, never verified, and opens the next one

  Scenario: A saved official booklet can be read again inside the app
    Given the official booklet is saved on this PC
    When the owner asks to read it again
    Then only failed or missing questions are filled from its text layer
    And a scanned booklet is reported as needing the OCR command, with nothing changed

  Scenario: CSAT questions can be practised from the database
    Given a readable CSAT question
    Then it can be practised with the two-minute clock
    And it is scored only after the owner verified it and its answer

