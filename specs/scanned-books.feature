Feature: Scanned books
  A scanned book has page images and no text. The owner can make it searchable with Tesseract on
  their own computer. The text is a machine reading and is always marked as such.

  Scenario: Find Tesseract on any supported computer
    Given Tesseract is installed in a standard place on Windows, macOS or Linux
    When the app looks for the OCR engine
    Then it runs the program with "--version" and lists its installed languages
    And English and Hindi are offered only when their data is installed

  Scenario: The owner picks where Tesseract is
    Given Tesseract is not in a standard place
    When the owner picks the program file and confirms
    Then the app keeps that place only if the file is named tesseract and answers "--version"
    And a relative path, a network path or another program is refused

  Scenario: Books that need OCR are offered it on import
    Given a PDF whose pages have no readable text
    When the owner adds it
    Then the library shows "Make searchable" for that book
    And nothing is read until the owner starts it

  Scenario: Make a book searchable in the background
    Given a scanned book and a working OCR engine
    When the owner starts "Make searchable"
    Then pages are read one by one while the rest of the app stays usable
    And progress shows pages done, pages that failed and the average confidence
    And the original PDF is never changed

  Scenario: OCR text is ordinary study text, marked as OCR
    Given a page was read by OCR
    Then its paragraphs can be searched and used for start and end bookmarks
    And the recall gate and syllabus tagging work on a session over them
    And every paragraph says it is OCR text and how confident the reading was

  Scenario: Pause and resume
    Given a book is being read
    When the owner pauses and later resumes
    Then finished pages are kept and are not read again

  Scenario: Resume after a restart
    Given a book was being read when the app closed
    When the app starts again
    Then reading continues with the first page that is not done

  Scenario: Cancel removes the machine text
    Given a book was partly read
    When the owner cancels and confirms
    Then its OCR paragraphs are removed and the book is unsearchable again
    But if a study session already uses the book, cancelling is refused and pausing is suggested

  Scenario: The owner's correction wins
    Given the owner saved a corrected transcript for a page
    When the book is made searchable, before or after the correction
    Then that page uses the corrected text, not the OCR text
    And removing the correction brings back the machine text

  Scenario: Something is missing
    Given the PDF was moved or changed, or the OCR engine is gone
    When a page is about to be read
    Then the work pauses with a plain reason and finished pages are kept

  Scenario: One unreadable page does not stop the book
    Given one page cannot be read
    Then it is counted as failed, the other pages are read, and the owner can retry it

  Scenario: Other features can use the engine
    Given a page image or a PDF page
    When another feature asks for OCR
    Then it gets the text and, for every word, its confidence and its place on the image

  Scenario: Clearing library data removes OCR text
    When the owner clears Library data
    Then OCR text, progress and paragraphs are removed and the PDF files stay

  Scenario: The reader and search show what is OCR text
    Given a scanned book with OCR text
    When its paragraphs show in search or beside the page
    Then each one is marked as OCR text with its confidence, or as the owner's corrected text
    And bookmarks and study sessions can start from it
    But highlights, exact quotations and practice cards are not offered on it

  Scenario: Pages that need checking are listed
    Given a scanned book with a page that failed and a page read with low confidence
    When the owner looks at the book
    Then both pages are listed as pages to check, failed first by page order with their reason
    And a page the owner corrected is not listed, however low the machine confidence was
    And the list is paged, so a big book never sends every bad page at once

  Scenario: A big book stays responsive
    Given a scanned book with thousands of pages already read
    When progress is shown or reading resumes
    Then counts and average confidence come from one database aggregate
    And finding the next unread page returns one page without loading every page record

  Scenario: An unexpected reading error pauses instead of stranding the book
    Given a book is being read and something unexpected goes wrong
    Then the book is paused with a plain reason and finished pages are kept
    And the owner can resume it and reading actually runs again

  Scenario: Failed pages are counted per book
    Given one book had several pages fail in a row
    When another book has its first page fail
    Then the second book is not paused for the first book's failures

  Scenario: An unknown OCR language is refused plainly
    Given a book whose saved OCR language this app does not know
    When the owner starts or resumes reading
    Then it is refused with a plain reason, not a server error

  Scenario: Automatic reading on import is opt-in and off by default
    Given the owner has not turned on automatic reading
    When the owner adds a scanned PDF
    Then nothing is read until the owner starts it
    But if the owner turned automatic reading on first, the new book starts being read at once
    And if Tesseract is missing then, the import still succeeds and reading waits paused with a reason

  Scenario: Word places are kept and a searchable copy can be exported
    Given a page was read by OCR
    Then every word is kept with its confidence and its place on the page image
    When the owner exports a searchable copy
    Then the copy is a new PDF whose invisible text layer can be searched and copied, Hindi included
    And the original PDF is never changed
    And a page the owner corrected exports the corrected text, not the machine reading
