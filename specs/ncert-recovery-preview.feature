Feature: Tentative local NCERT suggestions and private receipt preview

  Scenario: Reject extra material at the panel
    Given one local PDF and one local Prelims question are selected
    When pasted receipt JSON contains question text, a path, or a review flag
    Then no receipt request reaches even the local API
    And the Reader stays closed

  Scenario: Recheck local source bytes at Reader open
    Given a compact candidate receipt and a matching pinned local question
    When the chapter span has one unique exact cover of one to three indexed chunks
    Then show the selected local words as tentative and recheck them on opening
    And never write a receipt, answer, or verification flag
    And refuse stale, ambiguous, unsupported or privacy-locked material

  Scenario: The separate suggestion ledger requires an explicit save
    When the owner confirms the current preview digest
    Then only tentative local tag metadata may persist
    And clearing the library revokes the preview and clears tags
