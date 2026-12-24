Feature: Owner-confirmed local study links from current-affairs headlines
  A heading imported from the owner's feed is not verified article text.
  No publisher is fetched and no model participates.

  Scenario: See transparent local matches and choose a link
    Given a stored headline mentions words in a syllabus topic and an imported local passage
    When the owner asks to find local study links
    Then the app shows the words, topic and local page that matched
    And no link is written until the owner explicitly confirms one
    And confirming the same link twice stores it only once after restart

  Scenario: A missing source, stale target, or absent confirmation cannot create a link
    Given another URL or a removed local target is supplied
    When a link is requested
    Then the sidecar refuses without inventing a passage or contacting an external service

  Scenario: Privacy deletes only related links in the corresponding domain
    Given a headline links to both a syllabus topic and a local passage
    When the owner deletes the Library data
    Then the passage link is removed but the topic link stays
    When the owner then deletes Current Affairs data
    Then the remaining headline links are gone but unrelated links are preserved
