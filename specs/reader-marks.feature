Feature: Marks on the page, time per page and PYQs of a range
  The owner marks what matters while reading, and can trust the times and counts that are shown.

  # Highlights
  Scenario: Select any text to highlight it
    Given an open PDF with its own text
    When the owner selects text on the page and presses Highlight, with an optional note
    Then the exact words are found again in the PDF page and saved once with the note
    And the highlight is drawn over those words, also after zooming, turning pages or reopening the book

  Scenario: The same words twice on a page
    Given a page that repeats a phrase
    When the owner highlights the second one
    Then the second one is drawn, not the first

  Scenario Outline: A highlight that cannot be proved is refused
    Given <case>
    When the owner tries to highlight
    Then nothing is saved and the reason is shown
    Examples:
      | case |
      | words that are not on that page |
      | a PDF file that changed or went missing |
      | another edition than the one in the library |
      | a scanned book whose text comes from OCR |

  Scenario: A stale window cannot overwrite a newer note
    Given a highlight whose note was changed elsewhere
    When an old version is edited or deleted
    Then it is refused and the newer note stays

  Scenario: Paragraph notes still show
    Given a paragraph annotation on this page
    Then its paragraph is marked on the page and its note is listed with the highlights
    And if the PDF can no longer be verified, only the number of hidden notes is shown

  # Vault
  Scenario: Highlights and notes go to the vault
    Given a vault folder is chosen
    When a highlight or note is saved, changed or deleted
    Then JARVIS/Highlights has one note for the book with every quote, page and note
    And everything the owner wrote outside the JARVIS part of that file stays byte for byte

  Scenario: The owner edited the JARVIS part
    Given the owner changed text between the JARVIS markers
    When highlights are saved again
    Then the file is left alone and the owner is told how to continue

  Scenario: The vault is missing or broken
    When a highlight is saved
    Then it is kept in the app and a warning says the vault note was not written

  # Time
  Scenario: Time counts only while the page is really being read
    Given the reader shows a page
    Then time is added to that page while the window is visible and there was input in the last two minutes
    And a hidden window, an idle reader, a locked reader or a sleeping computer adds nothing

  Scenario: More time than has passed is never stored
    When the same time is reported again or too much is reported
    Then no more than the time that has passed since the last report is added

  Scenario: Time as heat on the page strip
    Given time was recorded on some pages
    Then the page strip shades those pages by minutes, marks the current page and pages with highlights
    And the same numbers can be read as a list and used to open a page

  # PYQs of a range
  Scenario: PYQs that link to a range before it is started
    Given paragraphs in the chosen pages are mapped by the owner to syllabus topics
    When the owner explicitly checks up to 12 pages in the loaded edition
    Then the number of different PYQs with an accepted tag on those topics is shown, with each topic
    And only verified Prelims GS I questions with an owner answer and a current accepted tag/link count
    And stale or ambiguous mappings are omitted and reported; bounded results are labelled
    And no answer, revision, score, reminder or study credit is produced
    And changed bytes, incomplete indexed pages and a wrong edition are refused

  Scenario: Nothing is mapped in the range
    Then "Not enough data" is shown instead of a zero

  # Privacy
  Scenario: Highlights and reading time can be deleted
    When the owner deletes highlights, reading time or the library text in the privacy panel
    Then those rows are gone and study backups keep whatever was not deleted
