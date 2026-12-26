Feature: Every line of UPSC's syllabus has its microthemes
  The official wording is kept line by line with its source. Nothing in it may be left without a microtheme.

  Scenario: A line without a microtheme fails the build
    Given the official lines of Prelims, CSAT, Essay, GS I to IV and Sociology
    When a line, or one part of a line, has no microtheme in the shipped syllabus
    Then the check names the line and the part

  Scenario: No word of a line is passed over
    When a line has words that belong to no part and are not mere joining words
    Then the check names those words

  Scenario: The app shows UPSC's wording for a line
    Then the title of each line is UPSC's text, with only its listed spelling mistakes corrected

  Scenario: The finer breakdown is a draft
    Then every microtheme that UPSC did not word itself has source "draft" and is not reviewed
    And no node id that shipped before is gone

  # Ids already used by study records, tags and links never change. A broad microtheme keeps its id and gets
  # smaller microthemes under it.
  Scenario: Earlier records stay where they were
    Given a study session tagged to a microtheme that now has smaller ones under it
    Then the session still counts for that microtheme and for everything above it
