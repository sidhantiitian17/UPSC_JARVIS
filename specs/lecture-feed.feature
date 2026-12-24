Feature: Owner-curated study lecture feed
  Scenario: Only approved direct watch links enter the local feed
    Given a learner supplies a title, known syllabus topic and HTTPS YouTube watch URL
    Then the app saves a canonical video ID with owner-provided metadata
    And rejects malformed links, hosts, unknown topics and duplicates
    And never retrieves media or uses third-party discovery
  Scenario: Prioritize real saved candidates
    Then rank only saved IDs by selected current topic, known due subject and verified coverage gap
    And opening a saved video requires an explicit external browser click

  Scenario: Optional AI ordering cannot introduce a new video
    Given a local ranked queue of approved lectures
    When the owner previews the exact candidate metadata prompt and confirms the saved coach route
    Then one bounded request includes only candidate aliases, owner-entered titles and topic evidence
    And only an exact unique permutation of those aliases can reorder the chosen subset
    And invalid or unavailable model output preserves the local ordering
  Scenario: The owner clears the private local lecture list
    Given the desktop profile contains a saved lecture list
    When I open Settings Privacy and choose Clear local lecture list
    Then cancelling leaves it unchanged
    And explicitly confirming removes only that unchanged local list
    And a changed list requires a fresh confirmation
    And the list is excluded from study backups and unaffected by separate-database restore
