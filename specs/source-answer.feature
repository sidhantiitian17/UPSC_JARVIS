Feature: Explicit local source answer suggestions
  Scenario: Selected passage and explicit per-question consent
    Given a verified exact existing Library PDF paragraph and a saved enabled managed local model
    When the owner previews the paragraph
    Then no model request is made
    When the owner submits a question and confirms the exact source digest and local setup revision
    Then only the question and selected passage reach that local model through LLMClient
    And no shared cache, queue, grade or external service is used
    And the result contains an exact extract inside a literal contiguous source citation or an abstention
    And literal text evidence is not represented as factual or semantic correctness

  Scenario: Changed evidence or permission is not guessed
    Given an earlier preview
    When the source edition, indexed offsets, model target, consent revision or selected document changes
    Then an old action is refused and a response for a changed selection is discarded
    And the original passage remains available for manual reading without AI

  Scenario: One bounded transport reply
    Given a verified source selection and a confirmed local question
    When the local response redirects, uses compression, or exceeds 64 KiB
    Then the feature abstains without retry, schema repair or additional model requests

  Scenario: Revocation before and after request admission
    Given a preview for an enabled selected local model
    When the model is revoked before the final pre-dispatch settings check
    Then no request is made
    When revocation occurs after an earlier request passes that check
    Then the already admitted request may still be sent or finish
    And a result for the revoked revision is discarded
