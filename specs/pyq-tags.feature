Feature: Tagging PYQs to syllabus nodes
  Each previous-year question is linked to the syllabus nodes it tests. A model only suggests;
  a tag counts only after the owner accepts it.

  Scenario: Suggestions come from the LLM, with a keyword fallback
    Given a PYQ with a stem
    When the owner asks for tag suggestions
    Then the question and its options go through local-only LLMClient task "tag_chunk" with the leaf syllabus nodes as candidates
    And if the model is unavailable a keyword match against node titles is used and labelled as such
    And a question without text cannot be tagged

  Scenario: No topic fits
    Given a question that none of the candidate topics fits
    When the model answers "none"
    Then nothing is suggested and the keyword match does not guess a topic

  Scenario: Only the owner's accepted tags count
    When the owner accepts a suggestion
    Then it becomes an accepted tag and a graph link from the PYQ to the node
    And rejecting removes the link and the suggestion is never offered again for that question

  Scenario: Suggesting again keeps the owner's decisions
    Given accepted and rejected tags
    When suggestions are requested again
    Then accepted and rejected tags are unchanged, old pending suggestions are replaced and nothing is duplicated

  Scenario: The owner can add a tag by hand
    Then a known syllabus node can be added as an accepted tag with source owner and an unknown one is refused

  Scenario: Untagged questions can be suggested in a batch
    Then a batch with a limit suggests tags only for questions that have text and no tag yet

  Scenario: PYQ tag suggestions do not transmit the question to an online service
    Given a cloud provider is configured but the local model is unavailable
    When the owner requests tag suggestions
    Then the keyword fallback may suggest local tags
    And no online model receives the question or its options

  Scenario: Suggesting tags does not stall the app
    Given a local model that is slow to answer
    When tags are suggested for one question or a batch
    Then the rest of the app keeps responding
    And a tag the owner adds meanwhile is kept
    And a suggestion for text that changed meanwhile is discarded

  Scenario: The owner starts a batch suggestion from PYQ Lab
    Given imported questions
    When the owner presses the batch suggestion button
    Then one batch of at most 20 questions is requested and the counts are reported
    And nothing is requested before the button is pressed
    And the screen says suggestions count only after the owner accepts them
