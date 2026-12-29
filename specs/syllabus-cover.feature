Feature: What is covered of the whole syllabus, microtheme by microtheme
  Four steps are looked up from records the app already keeps: read, recalled right after reading, a past
  question tried, recalled again later. Nothing is typed in by hand and nothing is called mastery.

  Scenario: An untouched microtheme is easy to see
    Given a microtheme with no record
    Then it is "untouched", and every heading above it counts it as untouched
    And the panel can show the untouched ones alone

  Scenario: Each step comes from its own record
    When a reading session tagged to the microtheme has ended, the read step is done
    And when its recall gate is passed on checked questions, the recall step is done
    And when a tagged past question is scored or a Mains answer on it is submitted, the question step is done
    And when a card from it is answered right on a later occasion, the revision step is done

  Scenario: Covered means every step that can be done
    Given a microtheme that was read, recalled and revised
    When past questions are tagged to it but none was tried
    Then it is "started"
    When no past question is tagged to it
    Then it is "covered", and the headings above say how many were covered without a past question

  Scenario: Progress adds up
    Then a topic, a subject and a paper each show how many of their microthemes are covered, started, untouched
    And a book page read for two microthemes is counted once in the heading above them

  Scenario: A record on a heading is shown, not spread
    Given a session tagged to a heading that has smaller microthemes
    Then the heading says it has records of its own
    And no microtheme under it is counted as touched because of it

  Scenario: Review one official line at a time
    When the owner starts the quick review
    Then one line of UPSC's syllabus is shown with everything that would be marked under it
    And "Looks right, next" marks exactly what is listed and opens the next line
    And "Skip" marks nothing
    And the app never marks anything by itself

  Scenario: A recall check is open
    Then the panel shows nothing until the check is over
