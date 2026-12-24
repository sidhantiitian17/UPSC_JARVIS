Feature: Local Prelims practice
  Scenario: Find questions
    Given imported Prelims papers and accepted syllabus tags
    When I choose a paper, year, subject, theme, microtheme or search term
    Then matching questions appear without failed OCR rows
    And unrelated branches on the same question cannot satisfy a single filter path

  Scenario: Quick practice
    When I request random questions
    Then I receive at most fifteen distinct questions
    And only verified keys contribute to my practice score

  Scenario: Test
    When I start a test from results
    Then answers remain hidden until I finish
    And I can review answers, skipped questions and bookmarks
