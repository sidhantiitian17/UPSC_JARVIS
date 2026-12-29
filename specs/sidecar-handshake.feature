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

  Scenario: A stale listener takes the port after the engine dies during startup
    Given the engine proved its identity and then exited before secrets were sent
    And another local program is now listening on the engine's old port
    When the app is about to send the owner's saved secrets
    Then the secret transfer fails closed
    And the stale listener never receives the launch token or any saved secret
    And the app does not expose its proxy as ready

  Scenario: The proof and the secret travel on the same connection
    Given the engine has just become ready
    When the app sends a saved secret to it
    Then the identity proof and the secret use the same connection
    And if that connection closes between the proof and the secret, nothing is sent

  Scenario: A listener tries to redirect a secret-bearing request elsewhere
    Given a listener answers a secret-bearing request with a redirect to another program
    When the app sends the request
    Then the redirect is refused and never followed
    And the other program receives neither the token nor the secret
