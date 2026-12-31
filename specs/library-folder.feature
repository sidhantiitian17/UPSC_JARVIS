Feature: Library folder, book topics, removal and first run
  The owner puts PDFs in one folder and they are ready to study, with every result visible.

  # Folder import
  Scenario: A new PDF in the library folder is added by itself
    Given the owner chose a library folder and automatic import is on
    When a PDF is copied into that folder or one of its sub-folders
    Then it is read in the background, page by page, without blocking the rest of the app
    And it appears in the library and in the list as added
    And the folder is watched from the start of the app, not only while a screen is open

  Scenario: Every file has a visible result
    Given a folder with a new book, a second copy of it and a damaged file
    When the folder is checked
    Then the list shows one as added, one as already in the library, and one as failed with a reason
    And a failed file is tried again when it changes or when the owner asks

  Scenario: A file that is still being copied waits
    Given a PDF whose size or time is still changing
    When the folder is checked
    Then it is not read yet and not shown as failed

  Scenario: Import can be paused
    Given automatic import is paused, or no folder is chosen, or the folder is missing
    Then nothing is read and the status says why

  Scenario: Deleting the library text pauses import
    Given books came from the library folder
    When the owner deletes "Library text" in Privacy
    Then the import list is cleared and import is paused, so the books do not come back by themselves

  # Connect with Drive (local synced folder)
  Scenario: The owner connects a synced Drive folder of NCERT books in one pick
    Given Google Drive for desktop already syncs the owner's NCERT folder on this computer
    When the owner picks that folder with "Connect Drive folder"
    Then it becomes the library folder, automatic import turns on and a check starts at once
    And PDFs in it and its sub-folders are imported by themselves, duplicates skipped by file hash
    And the card says how many PDFs were found and how many were detected as NCERT
    But Jarvis never asks for a Google sign-in: a cloud-only file must be synced or downloaded first

  Scenario: NCERT books are detected from their file names
    Given chapter PDFs named like "kegy211.pdf", a whole book named "keps2.pdf"
      and a book named "NCERT Class 12 Indian Society.pdf"
    When the connected folder is scanned by name only, without reading the PDFs
    Then the chapter files give their class, book code and chapter file
    And the whole book gives its class and book code, with no chapter claimed
    And the named book gives its class with no book code invented
    And a PDF with no NCERT code and no NCERT class in its name is not called NCERT

  Scenario: Detected NCERT books show their page-wise PYQ tags
    Given a detected book whose code the machine-drafted page tags know
    Then the card shows how many PYQs are tagged into that book
    And it says the tags are a machine draft, not owner-verified
    And opening an imported chapter PDF still shows its page-wise PYQs in the reader

  Scenario: Connecting a folder that is not there changes nothing
    When the owner connects a folder that does not exist on this computer
    Then connecting is refused with the reason and the old library folder stays

  # Moved files
  Scenario: A moved PDF is found again
    Given a book whose file is no longer at its old place
    When the same bytes turn up in the library folder, are added again, or are picked with "Find file"
    Then the book opens from the new place and keeps its notes, sessions and cards
    But a file with other bytes is refused and the old place is kept

  # Topics
  Scenario: Topics are suggested, never decided
    Given a book was added
    Then up to three syllabus topics are suggested from its words, or by the local model if the owner enabled it
    And nothing is sent when study AI is off
    And a suggestion counts only after the owner accepts it, and never as study time or coverage

  Scenario: A fourth owner-accepted edition produces a nonblocking topic budget warning
    Given three distinct current library editions are accepted for a syllabus topic
    When the owner accepts the topic for a fourth edition in the library
    Then the Library shows the actual accepted count and the suggested limit of three
    And pending suggestions, duplicate editions and sources of other topics are not counted
    And the warning never changes a topic decision, removes a book or blocks any action
    And after a topic link or edition is removed the warning reflects the remaining sources

  # Removing a book
  Scenario: The owner sees what goes with a book before it is removed
    Given a book with sessions, cards, highlights and notes
    When the owner chooses to remove it
    Then every kind of record that will go is listed with its number, and what stays
    And nothing is removed without confirmation, or if the list changed meanwhile
    And after removal other books keep all their records
    And the PDF file stays on disk and is not imported again by itself

  Scenario: A book in use is not removed
    Given a running study session on the book, or an open recall check that uses its questions
    Then removal is refused with the reason

  # Recently removed
  Scenario: A removed book can be added back from Recently removed
    Given a book was removed and its PDF is still at the same place, unchanged
    Then Recently removed lists its name, place, pages and when it was removed
    And adding it back needs confirmation and makes the book searchable again
    And its old sessions, cards and notes do not come back, and the list entry goes
    And the folder does not import it twice

  Scenario: A changed or missing file is not added back
    Given a removed book whose PDF was changed or is no longer at its place
    Then adding it back is refused with the reason and the list entry stays
    And forgetting the entry needs confirmation, deletes no file, and the folder
      still does not import the book by itself
    And deleting "Library text" in Privacy clears the Recently removed list

  # Search
  Scenario: A search result opens its page
    When the owner picks a library search result
    Then the book opens at the page of that result

  # First run
  Scenario: First steps on a new profile
    Given a profile with no folder, vault, exam date or book
    When the app opens
    Then Today offers four steps: library folder, vault, exam date and study AI
    And each step can be skipped, and all of them can be closed for good
    And online AI still needs its own notice to be accepted
    And a profile that was already set up never sees the steps

  Scenario: A PDF changes during restoration
    When a path is replaced between checking a removed book and adding it back
    Then the bytes used for extraction and storage must match the confirmed digest
    And the replacement must never be imported as the removed book
