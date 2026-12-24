Feature: Keep answer claims tied to a reviewed question
  A standalone Markdown file cannot independently prove an answer key's origin or edition.
  An untrusted label is unscored. A local owner answer is distinguished from an official key.

  Scenario: A Markdown file declares its own answer and verification
    Then the imported question requires in-app review
    And the claimed answer is an unscored suggestion rather than an official or owner answer

  Scenario: The source URL or digest is invalid
    When the owner marks a question verified
    Then a reference outside the official UPSC HTTPS hosts or a malformed digest is refused

  Scenario: Editing question content or changing the option order invalidates the old answer
    Given a question with an existing answer
    When the owner changes the stem or reorders choices without a fresh answer decision
    Then the old answer is removed and the question needs verification again
    And the editor does not silently resubmit the previous letter

  Scenario: A new edition conflicts with owner-reviewed content
    When reimporting the same question identity from a different source edition
    Then the original reviewed content, source and answer are retained together
    And the import reports the edition conflict without changing the original record
