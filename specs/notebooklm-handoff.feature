Feature: Manual NotebookLM handoff (WU-P07-008)
  JARVIS makes Google's external notebook easy to reach without transferring local documents.

  Scenario: Explain boundaries before presenting an external link
    Given the learner opens Settings
    Then the NotebookLM card describes a manual upload in Google's browser UI
    And it says not to use documents from Telegram or files without upload permission
    And no NotebookLM link is active until the learner acknowledges those boundaries

  Scenario: Open the official NotebookLM home with no study data
    Given the learner acknowledges the cloud and source boundaries
    Then the only NotebookLM destination is "https://notebook.google.com/"
    And it opens externally without a referrer, document names, paths, or identifiers
    And visiting the link does not send any study data from JARVIS
    And no credentials, files, or API calls are required by JARVIS

  Scenario: Keep acknowledgement local and temporary
    Given the learner has acknowledged the boundaries
    When the learner clears the acknowledgement or reopens Settings
    Then the NotebookLM link is no longer active
