Feature: A submitted Mains answer can carry owner-confirmed exact local PDF citations
  Question provenance, supporting passages and self-review remain separate.
  A citation is not an automatically verified factual claim or exam mark.

  Scenario: Select and attach a real passage from the owner's library
    Given a submitted answer and an owner-selected indexed passage
    When the owner confirms that exact document, page and excerpt
    Then the app verifies the original PDF edition and the quoted offsets before saving it
    And it does not alter the answer, rubric, ratings or model prompt

  Scenario: A changed passage cannot silently replace existing evidence
    Given an immutable attachment and a file or index that no longer matches
    When the owner verifies the citation
    Then the state is unresolved and no stored excerpt is released as current evidence
    And removing the attachment leaves the answer intact

  Scenario: Privacy deletion also removes stored evidence copies
    Given a submitted attempt with an attached excerpt
    When the owner deletes the attempt, clears Mains practice or clears Library text
    Then the corresponding citation copies are removed at the same time
    And deleting Library text does not delete the Mains answer
