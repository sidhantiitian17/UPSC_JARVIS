Feature: Lecture desk
  Scenario: Gate YouTube before playback
    When I approve a channel or playlist and check a lecture
    Then only a positive UPSC classification unlocks that video

  Scenario: Study a lecture
    When I link a syllabus node and play a lecture
    Then watched time accumulates separately from verified minutes
    And I can ask about available transcript text and export timestamped notes to Obsidian

  Scenario: Manual Web Assist
    When I copy a prompt and personally paste and send it in a supported chat
    Then Capture imports the latest assistant response without sending anything

  Scenario: Control lecture history
    Given a watched lecture with a syllabus link
    When I back up my study data
    Then its link and watched seconds survive restore but source approvals stay on this device
    And deleting study history clears the live lecture log

  Scenario: Capture mixed reply content
    Given a visible assistant paragraph followed by a table and a closing line
    When I press Capture
    Then the Markdown includes the paragraph, table headers and cells, and closing line in order

  Scenario: Launch the isolated lecture fixture on a source app
    Given a source checkout and an absolute Python lecture fixture path containing spaces
    When the native smoke starts the sidecar
    Then the locked sidecar project's Python runs the fixture without a shell or file association
    And the loopback port is passed as an argument, never a secret
    And ordinary binary overrides and packaged sidecar launch stay unchanged

  Scenario: Restrict the source smoke to known local fixtures
    Given the desktop app is running from source
    When an override points at an unrelated Python script or a remote path
    Then the launcher refuses it before starting an interpreter
    And the packaged launcher and ordinary executable overrides stay unchanged

  Scenario: Follow the synthetic short link before authorizing a lecture
    Given the isolated source sidecar is ready and the guest uses only synthetic HTTPS pages
    When I open the short link in Focus Browser
    Then the guest reaches the expected watch address before the source check
    And the unapproved lecture stays muted

  Scenario: Trust the built renderer in a source smoke
    Given an inherited renderer URL override, even with different casing or an empty value
    When the isolated lecture smoke starts
    Then only the built renderer determines the trusted document
    And a read-only Focus Browser extension call succeeds before guest navigation

  Scenario: Verify a real note inside the synthetic vault
    Given a temporary lecture profile whose path may include a Windows short name
    When the synthetic student saves a timestamped note
    Then the fixture uses an existing canonical vault inside that profile
    And one Markdown file contains the study text and a link to the expected lecture

  Scenario: The owner can approve one video without Study AI
    Given a locked lecture whose channel or playlist the owner has allowed
    When the owner chooses "I approve this video"
    Then that one video unlocks, including a motivation video the AI check would refuse
    And the Shorts setting still holds, and the next video starts locked again
