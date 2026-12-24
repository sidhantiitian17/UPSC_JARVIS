Feature: Original CSAT logical ordering
  Ordering is an opt-in synthetic topic in the existing local CSAT practice session.
  It does not change any numeracy topic or represent official questions, marks, or weighting.

  Scenario: Ask a finite ordering problem with one solution
    Given the owner chooses 5 or 10 questions from Logical ordering
    Then each question names five distinct participants and gives precise left-to-right clues
    And exactly one permutation satisfies all clues
    And no fewer than two clues are each necessary to distinguish the correct printed option
    And one of four distinct listed positions is correct

  Scenario: Keep unattempted solutions hidden, explain the submitted item
    Given the owner has opened the set without submitting an answer to the item
    Then no answer or worked arrangement is included in the item view
    When the owner submits a listed option
    Then the same immutable local receipt includes the intersection count for each clue and the final order
    And no new score, model call, or saved study record is created
