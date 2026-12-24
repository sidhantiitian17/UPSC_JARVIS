Feature: Packaged sidecar resource contract
  Scenario: Packaged launch is independent of the checkout and PATH
    Given the resources directory contains a standalone platform executable and shipped configuration
    When Electron resolves the packaged sidecar
    Then it selects the absolute executable and explicit config paths
    And it does not invoke uv or the checkout

  Scenario: Missing packaged resources refuse before starting
    Given a required executable or config file is missing
    When Electron resolves the packaged sidecar
    Then it reports the missing resource and does not fall back to development
    And an explicit packaged executable override must be an absolute existing file

  Scenario: Development remains unchanged
    Given Electron is not packaged
    Then the existing uv and explicit executable override paths remain supported

  Scenario: Reject a partially empty packaged syllabus without pruning saved nodes
    Given the owner has a valid seven-paper packaged syllabus and a saved study database
    When one mandated syllabus file becomes empty, missing, or invalid
    Then neither startup nor a syllabus reload may sync the incomplete ontology
    And the existing syllabus nodes remain unchanged
