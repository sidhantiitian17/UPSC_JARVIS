Feature: Exact local native English Mains source eligibility
  Scenario: An independently checked native crop awaits explicit confirmation
    Given the owner-imported GS-I whole question has revision zero
    And its exact local historical PDF and same-page printed boundaries match
    When the native crop contains the entire prompt and exact marks and word limit
    Then the source preflight returns a challenge but no candidate-preview eligibility
    When the same fresh proof is explicitly confirmed
    Then candidate-preview eligibility is true
    And no owner-reviewed, owner-verified or import flag is set

  Scenario: Untrusted or unsupported source remains held
    Given the native crop is ambiguous, clipped, changed, scanned or unsupported
    When source eligibility or confirmation is requested
    Then the request is refused
    And the external OCR diagnostic remains held
    And no row or NCERT passage is changed or opened

  Scenario: Explicit renderer comparison only
    Given a user opens an eligible saved English GS-I question
    When the exact challenge-bound original crop has loaded
    Then confirmation remains disabled until they affirm the comparison
    And a changed crop, question, recall gate or privacy state invalidates the preview
    And the renderer displays source eligibility only without an NCERT match or saved tag

  Scenario: Reject ambiguous whole-question boundaries
    Given a crop with a printed subpart or a following decimal or empty marker
    When the local source is checked
    Then eligibility is refused even when the saved prompt matches
