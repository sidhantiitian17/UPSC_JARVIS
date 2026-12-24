Feature: Reopen exactly linked saved headline metadata from the syllabus
  Scenario: Owner opens a syllabus node's local headlines
    Given saved headlines including explicitly confirmed links to this exact syllabus node
    When the owner selects linked headlines on that node
    Then the bounded list counts and displays only currently saved, registered, owner-confirmed headlines
    And no passage, private tracker note, source fetch or inferred fact is included

  Scenario: A linked headline or node disappears
    Given a previous confirmed link
    When its headline, link or node is removed and the owner reloads
    Then the old entry is absent or the node is reported missing
