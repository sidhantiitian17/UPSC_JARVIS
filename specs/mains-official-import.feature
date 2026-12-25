Feature: Questions from an official Mains PDF that the owner has downloaded
  The app never downloads a question paper. It reads a PDF the owner added to the Library and proposes
  the questions it can cut out. Nothing enters the bank until the owner confirms that one question.
  No Mains paper is stored in the repository, so real layouts are tested only by the owner.

  Scenario: Read the questions of one paper
    Given the owner picks a Library PDF and says which paper and year it is, with its official address
    When the app reads the PDF
    Then each numbered question or lettered part is listed with its page, text, marks and printed word limit
    And Hindi lines, page codes and page numbers are left out
    And marks that are not 10 or 15 are shown, with the note that the bank has no timer for them
    And nothing is saved

  Scenario: Confirm questions one at a time
    Given the proposed questions of a paper
    When the owner corrects one question's text and confirms it against the PDF
    Then only that question is saved, as an official question with its URL, file hash, page and number
    And the same question of the same file cannot be saved twice
    And without the confirmation nothing is saved

  Scenario: Refuse what is not that official paper
    Given an address outside upsc.gov.in, a file that changed since it was added, or a file whose hash
      differs from the one recorded for that paper
    Then the app refuses to read or save it and says why

  Scenario: A scanned paper
    Given a PDF whose pages are only pictures
    When its pages were read with OCR in the Library
    Then the OCR text is used and those questions say that a machine read them
    And without OCR text the app says so instead of listing nothing

  Scenario: A question number that could not be read
    Given question 3 has no readable number
    Then questions 1, 2 and 4 are still listed
    And the app says that question 3 was not found
