Feature: Read-only Mains GS-I private semantic receipt viewer
  Scenario: Owner explicitly selects supported local review metadata
    Given a bounded English GS-I receipt of an explicitly supported schema
    When the owner selects it in the Study metadata-only panel
    Then the panel shows printed number and declared source and paragraph identity hashes
    And distinguishes partial support, context, rejection and unresolved labels
    And no app question mapping, verification, Reader opening or save occurs

  Scenario: Unknown or malformed metadata remains held
    Given an unsupported schema, duplicate candidate, invalid count or claimed owner verification
    When the file is selected
    Then the viewer refuses it and clears the previous receipt
    And a stale file callback after privacy, recall or clear cannot restore it
