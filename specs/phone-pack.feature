Feature: Phone revision pack for Anki
  The due cards I already saw can go to my phone as an Anki deck file (.apkg) or as plain text (TSV).
  I review the exact cards once, then choose the file type. Nothing is sent anywhere.

  Scenario: Save the reviewed cards as an Anki deck
    Given I reviewed the exact cards of a phone export
    When I choose the Anki deck
    Then I get one .apkg file with a "UPSC JARVIS" deck and one note for each card
    And it holds the question, answer, source and due date as text, and no media or JARVIS schedule
    And no card, review, XP or schedule in JARVIS changes

  Scenario: Importing again updates the cards
    Given I imported a deck and then a question, its answer or its due date changed in JARVIS
    When I export and import the deck again
    Then each note has the same ID as before, so Anki updates it instead of adding a second one
    And the note type and deck also have the same IDs
    And the new export is marked newer than the old one

  Scenario: Card text is shown as text
    Given a question with <, & and line breaks
    Then the Anki note shows the same characters and lines

  Scenario: A changed selection is refused
    Given a card changed after I reviewed the export
    When I choose the Anki deck
    Then no file is saved and I am asked to review again

  Scenario Outline: Saving works on Windows
    Given Windows and a new file name in <place>
    When I save the TSV or the Anki deck
    Then <result>
    Examples:
      | place                              | result                                     |
      | a folder on a local drive          | the file is saved                          |
      | a USB drive without hard links     | the file is saved                          |
      | a network path or a mapped network drive | it is refused and nothing is written |

  Scenario: An existing file is never replaced
    Given a file with the chosen name exists
    When I save the TSV or the Anki deck
    Then the file stays as it is and I am asked for another name
