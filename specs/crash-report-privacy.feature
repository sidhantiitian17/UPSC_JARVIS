Feature: Local crash diagnostics cannot disclose study text
  Scenario: A renderer error contains arbitrary private text
    Given a crash in a known screen or slot
    When the error message or stack contains unquoted study text, short notes, or credentials
    Then the local log and support report contain only approved diagnostic metadata
    And the screen or slot and standard error category remain useful for troubleshooting

  Scenario: Previously recorded crash details contain private text
    Given an older local crash log with free-text details
    When the crash log is opened or a support report is built
    Then previously recorded entries are reduced to approved diagnostic metadata
    And the existing bounded log and original timestamps are retained
