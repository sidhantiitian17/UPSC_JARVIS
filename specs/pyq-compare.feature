Feature: Compare saved PYQ library citations
  The owner can compare two or three local indexed excerpts without inventing PDF highlight coordinates.

  Scenario: Compare explicitly saved excerpts and retain their citations
    Given a verified PYQ with two explicitly saved local passages
    When the owner compares the saved passages
    Then each excerpt shows its exact indexed page, book and imported-file digest
    And the question's year and accepted tags appear with the comparison
    And open-page links lead to the same page in the existing Reader

  Scenario: Never compare an unrelated or changed source
    When a requested passage was not saved or a saved file was replaced or moved
    Then the comparison is refused rather than showing an unbound excerpt
    And the Reader refuses changed bytes even if the file changed after comparison

  Scenario: View the saved pages side by side
    Given two or three saved passages have been compared
    When the owner opens the side-by-side view
    Then each book shows its mapped PDF page with the paragraph highlighted when it can be located exactly
    And the page scrolls to the highlight, or the paragraph is only quoted when it cannot be located
    And the linked question's year, stem and accepted tags appear above the pages
    And a PDF that differs from the compared edition is refused
    And pages are hidden while a recall gate or privacy lock is open

  Scenario: View compared library passages side by side
    Given Compare local books found verified passages in two or more books
    When the owner opens the side-by-side view
    Then each found book shows its passage page with the same highlighting rules

  Scenario: Visual comparison fails closed for stale files and ambiguous highlights
    Given the owner explicitly opens two or three distinct local books
    Then each pane validates its cited edition before showing a page or excerpt
    And a measured highlight requires the entire unique passage, not a matching prefix
    And a duplicate book, invalid locator or fourth pane is refused before any file read

  Scenario: The privacy boundary clears local comparisons
    Given an excerpt comparison and its visual panes are open or loading
    When privacy locks or the privacy revision changes
    Then the local comparison is discarded and a new explicit selection is required

  Scenario: The exact highlight appears before scrolling completes
    Given only the second pane has an exact passage
    When the reader finishes positioning both panes
    Then only the second pane scrolls to its highlight
