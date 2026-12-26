Feature: Sidecar stops when the app that started it is gone
  The desktop app starts the sidecar with its own process id in JARVIS_PARENT_PID.
  If the app is force-killed, the sidecar must not keep running as an orphan.

  Scenario: The sidecar exits after its launching app process disappears
    Given the app started the sidecar with its own process id in JARVIS_PARENT_PID
    When that app process is force-killed without stopping the sidecar
    Then the sidecar exits within a few seconds

  Scenario: A sidecar started through a launcher still stops with the app
    Given the sidecar was started by a launcher process that waits for it
    When the app process that owns the launcher is force-killed
    Then the sidecar exits within a few seconds and the launcher follows it

  Scenario: No parent id means no watch
    Given JARVIS_PARENT_PID is not set
    When the sidecar runs
    Then it keeps running until it is stopped normally
