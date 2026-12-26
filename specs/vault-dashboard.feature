Feature: Export a private local study dashboard as a Markdown snapshot
  Opt-in manual export complements, but does not change, the existing daily vault mirror.
  The snapshot needs no Obsidian plugin, connection, notification, live sync or automatic write.
  Separately, the owner may opt in to a live dashboard pair of JARVIS-managed notes:
  a Dataview DQL note plus a data note holding the same aggregate metrics as frontmatter.
  The Dataview plugin stays user-installed and optional; both notes stay readable without it.
  The bounded snapshot limits do not change: aggregate metrics only, no private notes,
  prompts, credentials, links or absolute paths, and owner files are never replaced.

  Scenario: Preview exactly what would be exported
    Given my configured local vault exists
    When I preview my study dashboard
    Then I see existing source-checked study coverage, due-card counts and streak metrics
    And the preview does not reveal the absolute vault path or contain private notes, prompts, credentials or links
    And nothing is written

  Scenario: Explicitly save the unchanged preview
    Given a preview with a bound snapshot and vault identity
    When I explicitly request that revision
    Then one Markdown file is created with the preview bytes at the displayed vault-relative name
    And scheduled reviews, progress and local source records are unchanged
    And an existing file is never replaced, including a link to another file

  Scenario: Refuse a stale snapshot or changed destination
    Given the displayed preview
    When a source metric or the configured vault identity changes
    Then saving that old revision is refused without writing a file

  Scenario: Export outside the study archive
    Given I have saved a snapshot
    Then the app explains it remains a separate unencrypted file in the chosen vault
    And the snapshot is not erased by deleting the in-app study record

  Scenario: Report the true outcome when staging cleanup fails
    Given a new snapshot was successfully published
    When the temporary staging name is already gone or cannot be removed
    Then the app still reports the confirmed snapshot and warns if the staging file may remain
    And it never retries by replacing the final file

  Scenario: Avoid cleanup in a replacement vault
    Given the path-based write fallback staged the proposed snapshot
    When the configured vault directory is moved and replaced
    Then saving is refused and cleanup never unlinks a similarly named file in the replacement folder
    And any temporary file left in the original vault is disclosed

  Scenario: Preview and enable the live dashboard pair
    Given my configured local vault exists
    When I preview the live dashboard
    Then I see the exact Dataview DQL note and data note that would be written
    And the data note carries the same aggregate coverage, due-card and streak metrics
    And nothing is written
    When I explicitly enable that revision
    Then both managed notes are created with the preview bytes
    And enabling again from a fresh preview refreshes only those managed notes

  Scenario: Refuse a stale live preview or an owner file in the way
    Given a live dashboard preview
    When a source metric or the configured vault identity changes
    Then enabling that old revision is refused without writing either note
    And an unrelated owner file at either managed name is never replaced
    And neither note is written when one name is blocked

  Scenario: Auto-refresh only unedited managed notes after a checked gate
    Given I have enabled the live dashboard
    When a checked study gate finishes and the vault mirror runs
    Then the data note is refreshed with the current aggregate metrics
    And the Dataview note is left as the managed query note
    But if I edited either managed note myself
    Then the refresh leaves my edited bytes untouched and studying still completes
