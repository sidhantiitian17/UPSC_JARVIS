Feature: Original CSAT reasoning, data interpretation, and session practice history
  Syllogisms, number series, and table-based data interpretation are opt-in synthetic topics
  in the existing local CSAT practice session. Practice history stays ephemeral in memory.

  Scenario: Solve original deductive syllogisms with an exact truth-table check
    Given the owner chooses 5 or 10 questions from Syllogisms
    Then each question gives two categorical statements and two conclusions
    And an independent finite-model check confirms exactly one of the four conclusion options follows
    And worked steps stay hidden until submission

  Scenario: Solve original number series with exact integer patterns
    Given the owner chooses 5 or 10 questions from Number series
    Then each question gives a finite integer sequence with one missing term and four distinct options
    And exact arithmetic confirms the missing term and step-by-step rule after submission

  Scenario: Solve original table-based data interpretation with exact rational arithmetic
    Given the owner chooses 5 or 10 questions from Data interpretation
    Then each question includes a compact fictional numeric table and four distinct options
    And exact rational arithmetic confirms the answer and worked steps only after submission

  Scenario: Review ephemeral practice result history across sets in the current session
    Given the owner starts and answers questions across one or more local CSAT sets
    When the owner requests the local CSAT history
    Then the sidecar returns recent sets with topic, size, answered, correct, incorrect, and practice accuracy
    And per-topic totals summarize only answered items in the current process
    And no XP, FSRS card, gate result, or permanent database record is written
    And nothing is labelled as predicted UPSC marks
