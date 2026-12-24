Feature: Export a private local study dashboard as a Markdown snapshot
  Opt-in manual export complements, but does not change, the existing daily vault mirror.
  No Obsidian plugin, connection, notification, live sync or automatic write is needed.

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
