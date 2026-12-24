Feature: native desktop functional smoke follows current study evidence rules
  Scenario: a short source-backed quiz completes without awarding new credit
    Given the built desktop app starts with a disposable empty profile
    And a local invented PDF yields at least three but fewer than ten valid questions
    When the learner completes the study bookmarks and recall quiz
    Then the result is labelled practice only
    And no new FSRS cards or verified credit is created
    And the gated vault mirror does not write a checked-session note for that short practice
  Scenario: a full deterministic gate still supports checked revision
    Given at least ten reconstructable questions from another invented PDF
    When all answers are intentionally wrong and finish is retried
    Then the checked result has zero XP and exact one-card-per-wrong-question history
    And the local vault has checked-session and daily notes
  Scenario: the current privacy categories are provided by the actual sidecar
    Given the app has a saved local study history
    When the privacy summary is loaded through the actual Electron bridge
    Then every named currently supported category is present
    And the study-history count is positive
  Scenario: local CA snapshot and manual Mains prompt flow through the desktop bridge
    Given an empty disposable study profile without model credentials
    When the owner imports an invented RSS snapshot and labels its headline
    And saves a synthetic Mains practice draft
    Then the local shelves show the persisted user-owned data
    And neither workflow earns verified study credit or needs a model
  Scenario: the optional two-minute warm-up earns no study receipts
    Given the checked short gate completed and Today is visible
    When the owner starts and cancels the warm-up
    Then a native warm-up timer appears and disappears
    And review stats, pending gate and verified XP/minutes are unchanged
  Scenario: hypothetical attempt strategy runs without counting an actual attempt
    Given the locally imported PYQ papers are visible
    When the owner compares two expected-value scenarios with fictional assumptions
    Then the native renderer shows the exact rational points and difference
  Scenario: directive coaching does not mutate a saved timed answer
    Given the current exact fictional Mains prompt has a saved answer and deadline
    When the owner opens Directive coach and changes its suggested guide
    Then the original attempt ID, revision, answer and deadline are unchanged
  Scenario: modeled retention is distinct from logged review
    Given the full source-backed gate and one CAS-protected rating completed
    When the owner requests forgetting-risk estimates on Insights
    Then the native renderer shows the actual eligible/modelled/unknown card counts
    And the weekly review log stays unchanged, without claiming precise decay or exam marks
  Scenario: statement count trainer reveals one immutable fictional answer
    Given the checked-in local PYQ inventory is imported
    When the owner chooses a count for three invented statements and checks it
    Then the revealed count follows the displayed verdicts and the choice is frozen
    And the next round clears its reveal, without changing saved practice or XP
  Scenario: a short writing drill is tied to the displayed private question
    Given an invented bank question and an unrelated saved Mains draft
    When the owner enters two short scratch passages and closes the drill
    Then reopening has empty fields and no attempt or saved draft changed
  Scenario: a compact diagram preserves clipped labels without persistence
    Given the native Mains screen is compact
    When the owner enters wide glyphs into a temporary diagram and closes it
    Then the actual SVG node clips render within the panel and full label is retained for accessibility
    And reopening shows default labels without changing attempts
  Scenario: a headline shows scope-specific static evidence only after confirmation
    Given an invented imported headline and the earlier short practice with zero checked credit
    When the owner searches local syllabus material and confirms exactly one matching node
    Then only that node is saved and its zero verified evidence remains separate from recorded study
    And no renderer publisher request occurs or coverage changes
  Scenario: evening preview reveals a still-eligible review receipt without rating it
    Given the existing checked gate has produced a naturally due card
    When the owner opens the preview and reveals its recorded answer
    Then the exact current eligible card is visible and its receipt and history are unchanged
    And a locally served preview records only its non-authorizing exposure marker
    When the existing CAS test rates that card while an old preview remains open
    Then that old preview refuses to reveal the changed card without additional rating effects
  Scenario: a linked passage is shown only after explicit local verification
    Given the existing fictional PDF and saved headline but no passage link
    When an unlinked passage verification is requested
    Then it remains pending without a quote
    When the owner explicitly confirms that local passage and verifies it
    Then the exact bounded quote and independent PDF hash are shown
    And the verification does not mutate linked records, coverage, or credit
  Scenario: missing PYQ practice receipt cannot reveal source candidates
    Given no practice receipt for a fabricated UUID in the isolated profile
    When the authenticated renderer bridge requests that receipt's sources
    Then it is refused without source candidates or changes to saved practice evidence
  Scenario: a pending recall gate owns keyboard and focus
    Given a real pending local recall gate
    Then focus is inside the dialog and the background is inert
    When Tab and Shift-Tab cross the dialog and emergency confirmation boundaries
    Then focus stays in the active dialog without triggering Skip
    And modified, repeated and editable-origin keys do not select or submit an answer
    And ordinary local answer and confidence keys continue to work
    And closing the result restores focus to the normal application
  Scenario: review shortcuts only belong to the active review region
    Given a naturally eligible review card in the existing local queue
    When a key originates outside review or is modified, repeated or editable
    Then no new rating is recorded
    And an intentional unmodified local choice reveals the answer
    And the card remains available for the existing CAS test
  Scenario: recovery preview does not commit or exceed budget
    Given today's plan is already committed and yesterday has no saved commitment
    When the owner previews a bounded remaining budget and then zero minutes
    Then no deficit or recovery allocation is invented, blocks stay within the chosen budgets
    And the committed plan and XP remain unchanged
  Scenario: PDF and timer shortcuts only belong to intentional controls
    Given a real two-page fictional PDF in the disposable library
    When the owner presses an arrow outside the PDF viewer
    Then neither its page nor persisted position changes
    When the owner focuses the zoomed scrollable viewer and presses the arrow
    Then native horizontal scroll occurs before any page turn
    When the owner focuses the fit-width viewer at its edge and presses the arrow
    Then the actual second page renders and its position persists
    And the owner can return to page one
    When a real focus timer is running and Space is pressed outside or with a modifier
    Then the timer status does not change or duplicate
    And the intentional existing pause and resume interaction still works
  Scenario: viewing a question's unenrolled three-pass progression has no effects
    Given the existing imported question and no progression plan
    When the owner views and leaves its exact three-pass panel without enrolling
    Then the plan remains absent and practice, review and XP receipts remain unchanged
  Scenario: backup and restore use the current schema
    Given the existing private synthetic profile
    When the owner chooses a new database via the native test dialog adapters
    Then the verified restore confirmation reports current schema 18
    And the existing active-profile and overwrite refusal checks still pass
  Scenario: native privacy confirmation is modal, category-bound and cancellable
    Given a nonempty synthetic study history and a second nonempty stored-data category
    When the owner opens the study-history deletion confirmation with Enter
    Then it names that exact category, count and warning and defaults focus to Keep my data
    And the navigation, backup, restore and both underlying category actions are inert
    When the owner traverses Tab and Shift-Tab across the modal's ends
    Then focus wraps inside the exact modal without changing category or confirming deletion
    When the owner presses Escape
    Then focus returns to the opener and privacy summary and XP remain unchanged
    And the existing actual backup and restore journey remains operable
