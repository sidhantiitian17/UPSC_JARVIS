Feature: Hindi interface for book questions and independent reader tools

  Scenario: Switching language keeps the exact question, evidence and citation
    Given an open book question with an answer and an exact indexed source
    When the owner changes the interface from English to Hindi and back
    Then authored labels, evidence caveats and buttons follow the interface language
    And the question, answer, quoted words and book title stay unchanged
    And switching languages neither refreshes the question nor sends another request
    And opening the source passes the same edition, page, quote and privacy revision

  Scenario: Reader tools switch language without making a new request
    Given a page strip with local reading time and a local book comparison
    When the owner changes the interface from English to Hindi and back
    Then page labels, reading time, comparison controls and exact-source caveats are localized
    And the selected books, typed query and exact source text are unchanged
    And the same page and source checks govern all navigation

  Scenario: Exact evidence stays unchanged across Reader locale changes
    Given a matched PYQ, an evidence-packet preview or a side-by-side PDF view
    When the interface language changes
    Then controls, source locations and uncertainty notices follow the interface language
    And the question, tags, passages, and proposed evidence input remain unchanged
    And locale changes do not open books, repeat lookups, approve a preview or send anything
