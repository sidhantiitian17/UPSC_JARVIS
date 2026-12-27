Feature: Privacy panel
  The owner can see exactly what JARVIS stores, where, and for how long, and delete it per category.

  Scenario: The panel lists every category with counts and locations
    Then it lists library text, study history, review cards and AI cache with counts
    And it shows the database path, the vault folder and the library folder
    And it states that API keys stay encrypted on this PC and that nothing leaves the PC except AI requests

  Scenario: Deleting needs explicit confirmation
    When a delete is requested without confirmation
    Then nothing is deleted

  Scenario: Deleting a category removes only that category
    When study history is deleted
    Then sessions, attempts, gate results and session tags are gone
    And library text, cards and the syllabus remain

  Scenario: Deleting library text warns about what depends on it
    Then the library category warns about dependent sessions, generated recall questions, and their cards
    When the owner confirms Library deletion
    Then copied generated and fallback recall text and its review cards/logs are removed
    And independent PYQ review cards are preserved
    And separate AI cache, vault files, and existing backups may still retain copies

  Scenario: Unknown categories are refused
    Given a category that does not exist
    Then the request is refused

  Scenario: Mains practice is visible and bulk-deletable
    Given there are submitted Mains attempts, an active draft and a customized rubric
    When the owner checks the privacy summary
    Then all Mains attempts count, including those older than the recent practice list
    And the summary does not include prompt, answer or notes text
    When the owner confirms deletion of Mains practice
    Then all its prompts, drafts, answers and self-reviews are gone after reopening the app
    And the rubric settings and unrelated study data remain
  Scenario: The AI storage count includes saved requests waiting in the queue
    Given the AI cache, usage ledger and queue contain records
    Then the AI storage count includes those three record types
    And confirming its deletion clears all three record types

  Scenario: Only the explicit connectivity action sends a synthetic test ping
    When the owner saves an online provider key
    Then no provider is called yet
    And the provider card says that Test AI sends a synthetic ping, possibly online, but no study content
    When the owner presses Test AI
    Then configured providers receive only a synthetic ping and no personal study content

  Scenario: Library disclosure counts exact paragraph annotations without exposing note text
    Given a local PDF and one owner-confirmed paragraph annotation
    When the owner reads the privacy summary
    Then the Library count includes the PDF and annotation, and its description and warning cover private notes
    And no note, paragraph quote, or source digest is disclosed in the summary

  Scenario: Paragraph annotations follow Library deletion, not Study history deletion
    Given an annotation still bound to a private local PDF
    When the owner deletes Study history
    Then the Library annotation remains
    When the owner explicitly confirms Library deletion
    Then the annotation and indexed chunks are gone, but the PDF file and independent PYQ cards remain
    And existing backups can retain copies

  Scenario: Only an exact current archive preserves private paragraph annotations
    Given a current schema 18 backup containing one annotation
    When the owner restores to a new database
    Then the exact private note, source digest and version are preserved
    And the saved passage is unavailable without the original PDF
    But a schema 17 archive is refused with no file published

  Scenario: Device consent never travels in a study backup
    Given online study AI consent and a live current-affairs source grant on this PC
    When the owner exports a study backup
    Then neither consent is in the archive, while non-consent AI preferences remain
    And restoring an older archive that contains them starts with both consents off

  Scenario: Wrong-question reports are counted and deletable
    Given the owner reported a recall question with a private reason
    When the owner checks the privacy summary
    Then the wrong-item reports count includes that report
    When the owner confirms deletion of wrong-item reports
    Then the report and its reason are gone and the question is no longer paused by it
