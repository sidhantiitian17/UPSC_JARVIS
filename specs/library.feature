Feature: Library
  The owner adds study PDFs; the app extracts text page by page, splits it into addressable
  chunks (page + character offsets) and indexes them for search.

  Scenario: Adding a PDF extracts, chunks and indexes it
    Given a text PDF with several pages
    When the owner adds it to the library
    Then the document is stored with its title and page count
    And every page's text is split into chunks that record page and character offsets
    And a full-text search finds the chunk containing a word from the PDF

  Scenario: The same file is never added twice
    Given a PDF already in the library
    When the owner adds the same bytes again, even under another name
    Then the existing document is returned and no chunks are duplicated

  Scenario: Chunk offsets are exact
    Given any stored chunk
    Then the chunk text equals the page text between its character offsets
    And no chunk exceeds the maximum size

  Scenario: Scanned PDFs are detected and flagged, not rejected
    Given a PDF whose pages contain no extractable text
    When the owner adds it
    Then the document is stored flagged as scanned with a warning
    And no chunks are created

  Scenario: A scanned PDF without text opens for reading only
    Given a document flagged as scanned
    When the owner opens it from the library
    Then its pages, zoom and last reading position work as in any other book
    And the reader says it is for reading only
    And no bookmark, study session, recall question or progress credit can start from it

  Scenario: Only real PDF files are accepted
    Given a path that does not exist, is a folder, or is not a PDF
    When the owner adds it
    Then it is refused with a clear message and nothing is stored

  Scenario: PDF content and indexed source stay bound to the same bytes
    Given a library import reads a PDF
    When the app extracts and indexes the PDF
    Then the content digest and page text come from the same bytes

  Scenario: A replaced PDF is not shown against the original notes
    Given a PDF was added to the library
    When that file is edited or replaced at the same path
    Then opening the original record refuses the changed file and explains how to add the new version
    And the reader does not offer bookmarks for the refused file
    And the original indexed source remains unchanged
    And adding the replacement creates its own document and source identity

  Scenario: Search words with punctuation reach the library
    Given the owner searches for text with brackets, an apostrophe, stars or dots
    When the request passes through the authenticated bridge
    Then those characters are accepted in the query string only
    And unsafe paths are still refused
