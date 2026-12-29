Feature: PDF reader
  The owner reads library PDFs in the app and always returns to where they stopped.

  Scenario: The reader gets the PDF bytes through the authenticated bridge
    Given a document in the library
    When the reader requests its file
    Then the sidecar returns the PDF bytes with content type application/pdf
    And an unknown document id returns 404
    And a document whose file has moved or been deleted returns a clear 410 message

  Scenario: Last reading position is restored
    Given the owner reads page 7 of a document and leaves
    When the document is opened again
    Then the reader opens on page 7
    And page positions outside the document are rejected

  Scenario: Page navigation and zoom
    Given an open document
    Then the owner can go to the next, previous or a typed page, within the page range
    And zoom in, zoom out and fit width, within sensible limits

  Scenario: Dark reading mode
    Given the app theme is dark
    Then pages are shown with inverted colours so long sessions are comfortable

  Scenario: Text layer for selection and later bookmarks
    Given a rendered page
    Then its text is selectable through a text layer aligned with the canvas

  Scenario: Scanned page images are drawn
    Given a PDF with an OCR text layer over CCITT, JBIG2 or JPEG 2000 page scans
    When the owner opens it in the Study reader
    Then the page image is visible, using decoders bundled with the app
    And no decoder is fetched from the internet

  Scenario: Turning pages during a slow render
    Given a large scanned page is still being drawn
    When the owner turns to another page
    Then the unfinished page is dropped and the newest page is drawn without an error

  Scenario: A broken PDF shows a friendly error
    Given the file cannot be opened
    Then the reader shows what went wrong and a way back to the library

  Scenario: Time runs out on a page with no readable paragraph
    Given a study session is running and the focus timer has expired
    And the current page has no readable paragraph
    When the owner looks at the Bookmarks panel
    Then the paragraphs of the last readable page of the session are offered as the end bookmark
    And the session is saved with its focused time instead of being cancelled

  Scenario: Time runs out and the owner is guided to the recall gate in one click (M3.2)
    Given a study session is running and the focus timer has expired
    When the owner looks at the Bookmarks panel
    Then a prominent card offers to end at the last eligible paragraph of the current page
      (or of the last readable page when the current page has none) and open the recall gate
    And nothing ends until the owner clicks it; choosing another paragraph by hand still works
    And one click saves the end bookmark with its focused time and opens the recall gate
