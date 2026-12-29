Feature: Every AI answer shows what it is grounded in (M1.6)
  Ask-Jarvis and the selected-passage answer already cite book page and paragraph.
  The coach and Mains surfaces in this group must say plainly what they used, and a citation must
  point at an exact place the owner can check. Nothing here calls an AI fact or
  quote verified, and no book text is sent anywhere new.

  Scenario: The study coach cites the counts it used
    Given the owner approved sending today's counts to their router
    When the coach answers
    Then the answer carries the verified minutes, due-review count and waiting-recall status it was based on
    And a notice says it is based only on those counts, is not grounded in the owner's books, and no book text was sent
    And without that approval nothing is sent, as before

  Scenario: A mains remark or doubtful fact locates its quote in the answer
    Given an AI remark or doubtful fact quoting the owner's own answer
    When the feedback is shown
    Then it carries the paragraph number and the character span of the quote in the whole answer
    And the span slices back to exactly the quote, even when the answer was read in parts
    And a doubtful fact is still only "check this", never called wrong or verified
