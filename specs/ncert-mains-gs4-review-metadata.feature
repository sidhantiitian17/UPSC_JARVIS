Feature: Local read-only Mains GS-IV English EN24 receipt view
  Scenario: Keep source page and book page distinct
    Given a synthetically valid English EN24 metadata receipt
    When the owner explicitly selects the local JSON
    Then the source physical page and book page are shown separately
    And the printed question subpart and declared D/T/R/U label are shown
    And the two excluded scopes remain held
    And no API is called or tag or owner flag saved

  Scenario: Ambiguous or contradictory metadata is rejected
    Given a duplicate or mismatched source, crop, score, rank or paragraph identity
    When the metadata is selected
    Then the receipt is refused without opening a source or saving anything

  Scenario: Bound the sample by the declared totals
    Then the minimum proposals implied by ranks cannot exceed the proposal count
    And no sampled support category can exceed its declared total
