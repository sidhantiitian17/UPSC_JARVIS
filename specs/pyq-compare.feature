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
