Feature: The app proves the local engine's identity before sending it any secret

  Scenario: Another local program grabs the engine's port first
    Given a program that is not the local engine is listening on loopback
    And it answers every request as if it were healthy
    When the app checks whether the engine is ready
    Then the check fails
    And that program never receives the launch token or any saved secret

  Scenario: The real engine proves itself without the token being sent
    Given the local engine was started by the app with a per-launch token
    When the app sends it a fresh random challenge
    Then the engine answers with a proof only the token holder can produce
    And the app accepts the engine as ready without sending the token

  Scenario: The engine chooses its own port
    Given the app starts the local engine
    When the engine begins listening on loopback
    Then it binds a port the operating system assigns at that moment
    And it tells the app that port over the pipe only the app can read
    And no port is freed in advance for another program to take

  Scenario: Secrets are pushed only after a fresh identity proof
    Given the engine has just become ready
    When the app is about to send the owner's saved secrets to it
    Then it first verifies a fresh challenge proof from the engine
    And if the proof fails, no secret is sent and the engine is stopped
