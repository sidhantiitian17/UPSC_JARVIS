Feature: Private local document inbox preview
  Scenario: Preview a folder I am authorized to use
    Given I affirm that I own or have permission to use the documents
    When I choose a folder in the system dialog
    Then I see only distinct local PDF filenames and sizes from that folder
    And nothing is imported, indexed, retained, or shared with a provider

  Scenario: Scan limits and unsafe entries
    Given the chosen folder contains nested folders, links, and non-PDF files
    Then none of those entries are previewed
    And the scan has hard entry, file-size, and total read limits
    And a failed scan does not reveal filesystem paths

  Scenario: Newly saved PDFs appear automatically during my foreground session
    Given I have started an inbox preview for one folder
    When I save an authorized PDF into that folder
    Then the next foreground refresh shows its name and size without an account connection
    And stopping, leaving Settings, closing the app, or replacing the folder revokes the scan
    And a refresh already running when I stop cannot publish stale results

  Scenario: Unchanged local PDFs do not consume the foreground polling read budget
    Given I have already previewed a document in the active inbox
    When the next refresh sees unchanged local file identity, size and timestamps
    Then its PDF signature and duplicate result are reused without reopening the file
    And stopping or choosing the folder again clears that session cache

  Scenario: Same-origin embedded frames cannot control the private inbox
    Given an embedded frame shares the renderer's trusted URL
    When it requests start, refresh or stop
    Then the native bridge refuses because only the top-level frame is authorized
