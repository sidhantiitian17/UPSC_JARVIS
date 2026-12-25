Feature: Source-bound statement-count training (M6.14)
  Scenario: Statements come from the owner's studied book, anchored to a verified PYQ
    Given a verified Prelims GS-I PYQ with a recorded official paper
    And a book the owner has studied whose lines match the PYQ topic
    When the trainer serves a round
    Then it presents three statements and count choices 0, 1, 2 or 3
    And the round view contains no verdicts, truth values or source lines
    And the round is labelled generated practice, not an official UPSC question and not verified

  Scenario: No source line means no question
    Given no studied book line matches the PYQ topic
    When the trainer is asked for a round
    Then it serves no question and explains that a studied source is needed first
    And it never falls back to fictional or unsourced statements

  Scenario: Reveal exact source lines after answering or skipping
    Given the owner has chosen a count, marked statements, or explicitly skipped
    When the owner submits
    Then each statement shows its verdict and the exact source line with book title and page
    And a false statement differs from its source line only in the mutated number
    And skip is recorded as skipped, distinct from a wrong count
