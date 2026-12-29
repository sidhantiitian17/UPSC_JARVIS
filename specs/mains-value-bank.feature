Feature: Owner-curated value-addition bank catalogue (M7.10)
  Scenario: Browse and search metadata only
    Given owner-saved local PDF paragraphs with categories and owner tags
    When the owner searches or filters the bank by text, category, tag or attestation
    Then only entry metadata is returned, never the passage or the private owner note
    And search matches metadata only, not note or passage text
    And no quote, judgment, committee or datum is seeded by the app

  Scenario: Nothing is labelled verified without owner attestation
    Given a saved entry the owner has not attested
    Then it is shown as not owner-attested, however exact its local edition check is
    When the owner reviews the exact passage and explicitly attests they personally
      checked the fact or attribution against that source
    Then the entry is shown as owner-attested, bound to that exact source digest
    And a stale source, wrong version or wrong digest cannot be attested

  Scenario: Attestation does not survive edits and can be withdrawn
    Given an owner-attested entry
    When the owner edits its category, note or tags, or withdraws attestation
    Then it returns to not owner-attested until the owner attests again
