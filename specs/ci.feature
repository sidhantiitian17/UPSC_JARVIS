Feature: Continuous integration
  Every push and pull request must prove the project still builds and passes its checks
  on the operating systems the owner and CI use, without handing CI more access than needed.

  Scenario: Checks run on Linux and on Windows
    Given a push or a pull request
    When the CI workflow runs
    Then lint, typecheck, JavaScript tests and Python tests run on ubuntu and on windows

  Scenario: The desktop app is smoke-tested for real on Linux
    Given the CI workflow runs on ubuntu
    When the app has been built
    Then the Electron smoke test launches it under a virtual display and checks the sidecar

  Scenario: Third-party actions cannot change under us
    Given any "uses:" line in a workflow
    Then it references a full 40-character commit SHA, not a tag or branch

  Scenario: The workflow token has least privilege
    Given the CI workflow
    Then its GITHUB_TOKEN permissions are read-only for contents
    And checkout does not persist the token in the git config
    And the workflow does not use the pull_request_target trigger

  Scenario: No test file is left unrun
    Given node:test files in the desktop app
    When the repository is verified
    Then they run as their own verification step

  Scenario: More of the built app is exercised on Linux
    Given the CI workflow runs on ubuntu
    When the app has been built
    Then the navigation and external mock import smoke tests also run under a virtual display

  Scenario: Windows signing is manual, fail-closed and never publishes a release
    Given the Windows SignPath signing workflow
    Then it runs only when the owner dispatches it manually from the default branch
    And it fails before building when the SignPath secret or variables are absent
    And the unsigned installer is only a short-lived workflow artifact submitted to SignPath
    And the signed installer is verified and kept as a workflow artifact, never a GitHub release
    And the generic Windows build commands still refuse unverified packages
