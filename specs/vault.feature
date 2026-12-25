Feature: Obsidian vault mirror
  Study sessions, cards and the daily summary are mirrored as plain Markdown into the owner's vault.
  The mirror is one-way, atomic and can never contain a secret.

  Scenario: Nothing is written when no vault folder is configured
    Given no vault folder is set
    When a gate is finished
    Then no files are written and the gate result is unaffected

  Scenario: A finished gate writes a session note
    Given a vault folder is configured
    When a gate is finished or skipped
    Then JARVIS/Sessions has a note with book, pages, focused minutes, retention, result and syllabus links
    And a failed gate lists the restudy pages with their verbatim quotes

  Scenario: Wrong answers become card files
    When a card is created or lapsed
    Then JARVIS/Cards has a file with the question, options, answer, explanation, source quote and node links

  Scenario: The daily note summarises the day
    Then JARVIS/Daily/YYYY-MM-DD.md lists the day's sessions as links and the verified minutes
    And rewriting it is idempotent

  Scenario: Writes are atomic and safe on Windows
    Then files are written to a temporary name and renamed into place with LF line endings
    And file names never contain characters Windows forbids

  Scenario: Secrets never reach the vault
    Given an API key is stored
    Then no vault file contains it
    And a note whose text contains a stored secret is refused instead of written

  Scenario: A broken vault never breaks studying
    Given the vault folder was deleted or is read-only
    When a gate is finished
    Then the gate still completes and the mirror failure is swallowed

  Scenario: A failed mirror is reported, not hidden
    Given a vault folder that can no longer be written
    When a gate is finished or skipped
    Then the gate still completes
    And the result says the vault note was not saved

  # Notes the links point to
  Scenario: Every link in a JARVIS note opens a note
    Given a vault folder is configured and a syllabus is loaded
    When a gate is finished or I update the vault notes
    Then JARVIS/Topics has one note for each syllabus topic, linked to its parent, sub-topics, sessions and cards
    And JARVIS/Papers has one index note for each paper with all its topics
    And JARVIS/Books has one note for each book in the library with its sessions and topics
    And JARVIS/Index.md links the papers and the books
    And every [[link]] in a JARVIS note names a file that exists

  Scenario: Long, repeated and unusual topic titles
    Given two topics with the same title, a title of 400 characters and a title with : / # [ ] in it
    Then each topic has its own file with a name Windows and Obsidian accept
    And names that differ only in upper and lower case are kept apart

  Scenario: A topic note never claims more than was studied
    Then it shows verified pages and sessions only
    And no topic is marked reviewed

  # The owner's own text
  Scenario: Rewriting a note keeps what I wrote
    Given I wrote text above or below the JARVIS part of a note and added my own properties and tags
    When JARVIS writes the note again
    Then my text, properties and tags are still there, byte for byte
    And only the JARVIS part and the JARVIS properties are new

  Scenario: Text I wrote inside the JARVIS part is not lost
    Given I changed the JARVIS part of a note
    When JARVIS writes the note again
    Then the file is left as it is
    And I am told how many notes were left and why

  Scenario: A note from an older version
    Given a note without a JARVIS part, written by an earlier version
    When it has only lines that the new note also has
    Then it becomes the new note
    When it has any other line
    Then the whole old text is kept and the JARVIS part is added below it

  # Due dates
  Scenario: Card due dates stay fresh
    Given card files in the vault and a review that moved a due date
    When the next gate finishes, I update the vault notes, or I leave the Today screen or the app window
    Then the due property of each card file is the current one
    And no other part of the file changes

  Scenario: Update the vault notes by hand
    When I press Update vault notes in Settings
    Then past sessions, daily notes, cards, topics, papers and books are written
    And I see how many notes were written, unchanged and left alone
    And nothing in my study record changes

  Scenario: Check every completed note for stored secrets
    Given I have a stored API key and a new vault
    When I finish a gate and the initial vault export completes
    Then the index exists and no exported Markdown file contains the stored key
