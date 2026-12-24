Feature: Bounded Antigravity ACP study-chat transport
  Scenario: Explicit question with aggregate study facts
    Given a trusted host provides an isolated ACP byte transport
    When the owner approves one study question
    Then the client negotiates ACP v1 and a fresh session without MCP capability
    And only the approved question and six aggregate facts are sent
    And a completed text-only reply is returned

  Scenario: Fail closed on native agent capability requests
    When an ACP agent requests files, terminal access or permissions
    Then no tool is authorized and the session is cancelled and closed
    And malformed frames, excessive output, timeouts and authentication requirements fail closed

  Scenario: Native installation is not readiness
    Given Windows sandboxing and isolated profile verification are pending
    Then no actual agy process is launched by this transport candidate

  Scenario: The study workspace invokes only an explicitly selected verified worker
    Given the native Antigravity worker is not connected
    When the owner opens the study chat
    Then the status explains why it cannot run and no study context is read
    When a trusted isolated worker is connected and the owner approves a question
    Then main reads the current-day six-fact context and returns one verified text-only response
    And cancellation and authentication-required are distinct states, without fallback
