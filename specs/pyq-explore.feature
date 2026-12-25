Feature: Explore local UPSC Prelims questions without revealing answers
  Scenario: Search stays within the selected paper
    Given the local library includes GS I, CSAT and Mains questions
    When a learner searches by literal stem or registered option text
    Then only matching non-failed questions in the chosen Prelims paper are returned
    And no answer, answer source or solution text is returned

  Scenario: Count and list use the same evidence filters
    Given a question with multiple accepted syllabus tags and another with a suggested tag
    When the learner selects a parent syllabus node
    Then accepted tagged descendants are included exactly once
    And suggested and rejected tags do not contribute
    And the exact total covers all result pages
    And every result links to the stable local question and exact revision

  Scenario: Unsupported filters do not silently broaden results
    Given a learner requests a paper or syllabus facet outside the supported local corpus
    Then the service returns a validation error

  Scenario: A question found through Explore opens even before its answer is verified
    Given an imported question whose answer the owner has not verified
    When the learner opens it from the results
    Then the same question opens
    And a link to an older revision is still refused

  Scenario: Search by words
    When the learner searches with one or more words
    Then a question matches when its stem and options together hold every word, in any order
    And a word matches at the start of a word and in its singular or plural form, never inside another word
    And connecting words such as "of" and "the" are not required
