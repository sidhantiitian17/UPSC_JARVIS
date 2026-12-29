Feature: Windows study recovery rehearsal
  Scenario: Prepare an installer without releasing one
    Given a Windows x64 Python 3.12 checkout and a new stage
    When packaging freezes the sidecar and stages the approved configuration
    Then migrations and sqlite-vec are present and static preflight must pass
    And the installer still refuses without independent pins and clean-machine acceptance

  Scenario: Recover in a second profile
    Given a native export to a private ZIP
    When a fresh desktop restores the archive outside its profile
    Then only a new database is published and a repeat restore refuses overwrite
    And Windows device aliases and a future schema cannot reach confirmation

  Scenario: Ship only the locked public certificate bundle
    Given the PyInstaller trust store is at the exact certifi bundle path
    Then only the reviewed public bundle digest passes inventory
    And a changed bundle or any other PEM is refused

  Scenario: Explain the installer hold
    When the Windows build refuses an unverified installer
    Then its repository documentation link resolves to the Windows rehearsal and pending release checks

  Scenario: Verify Telegram and audio in the frozen sidecar
    When Windows staging runs the frozen executable before writing the manifest
    Then it must import TelegramClient and WhisperModel without login or model downloads
    And a missing package or native dependency fails staging

  Scenario: Symlink checks distinguish privilege denial from a broken fixture
    When a test cannot create its symlink
    Then only Windows privilege error 1314 skips that test
    And every other filesystem error fails the check
