# WU-P01-823. Asked for by the owner on Dec 26, 2026: book search was weak on titles.
Feature: Finding a book by its title

  Scenario: The words people use
    Given the library holds "Indian Polity 6th Edition - M Laxmikanth"
    Then "laxmikant", "polity laxmikant book" and "indian polity" find it
    And book search names the books whose title fits before the passages
    And a number in the words, such as a class, must be in the title
    And when two books fit equally well the owner is asked, and nothing is opened or removed
