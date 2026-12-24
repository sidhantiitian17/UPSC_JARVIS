Feature: Owner-approved YouTube study lecture search
  A stuck learner can prepare a query for a known syllabus node without performing a network request.

  Scenario: A reviewed query is used once at the official search endpoint
    Given the learner selects a local syllabus topic and language preference
    When they preview the exact query, approve it and call the lecture-search tool
    Then that single approved search reads YouTube metadata through the dedicated key
    And original result order, titles and channel names are displayed as YouTube results
    And the tool response only acknowledges the result receipt without metadata

  Scenario: A model or stale request cannot widen the narrow search approval
    Given a preview is stale, revoked, unapproved or used
    When a search tool call tries to use it
    Then no request is dispatched
    And no credentials, private documents, media or data from another provider are sent

  Scenario: Quota and playback stay under owner control
    Given the local daily attempt budget is exhausted or the provider is unavailable
    When another search is requested
    Then no automatic fallback, retry, media download or playback occurs
    And the owner can separately save an official watch link to the local lecture queue
