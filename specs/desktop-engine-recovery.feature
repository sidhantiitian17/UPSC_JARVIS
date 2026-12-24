Feature: Desktop recovers when the local engine cannot start or stops

  Scenario: The launch command is missing
    Given the command that starts the local engine is not installed
    When the app starts the engine
    Then the app shows which command is missing instead of crashing
    And it does not retry that launch

  Scenario: A transient startup failure is retried once
    Given the engine exits before it is healthy
    When the next launch succeeds
    Then the engine is ready without any owner action

  Scenario: The engine stops after it was ready
    Given the engine is ready
    When the engine process exits unexpectedly
    Then the app says it is starting again and launches it once more
    And after repeated exits it shows a clear message asking the owner to restart the app

  Scenario: Closing the app does not restart the engine
    Given the engine is ready
    When the owner quits the app
    Then no new engine is launched
