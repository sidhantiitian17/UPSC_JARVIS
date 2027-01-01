Feature: Antigravity is the central AI brain (Phase 2 + 3)
  Every AI feature hands one named, whole agent task to BrainProvider.
  Antigravity runs it headless (agy -p) with its own loop, or over ACP for
  agent chat and mod building. It is never a raw model proxy behind this
  app's loop, no token ever enters the app, arguments are fixed with no
  shell, and its own file/command tools stay locked or unused.

  Scenario: A study feature runs through the brain when Antigravity is on
    Given Antigravity is signed in with the owner's plan, passed the lock
      test and is switched on (that switch is the consent; the connect card
      must say study material goes to Google through Antigravity)
    When Mains evaluation, Ask Jarvis, the CA digest/quiz, a lecture task
      or another wired study feature needs AI
    Then BrainProvider.run sends its named task template plus the feature
      material as one JSON input to agy -p --output-format json
    And sign-in (agy login --status) and usage (agy usage --json) are
      checked before the task starts
    And the reply is validated against the feature's JSON schema before
      anything uses it, and the result is labelled Powered by Antigravity

  Scenario: No silent fallback
    Given the brain is switched on
    When Antigravity is signed out, its quota is used up, it answers
      off-schema, or it cannot run
    Then the feature stops with a clear message and asks whether to use
      another AI or wait
    And the old provider ladder runs only when the owner explicitly
      chooses it, never by itself

  Scenario: Kill switches still win
    Given Study AI is switched off, or the offline switch is on
    Then no brain task starts and no other online AI is used instead

  Scenario: Image transcription stays on the old route, plainly
    Given a photo or page image to read (transcribe_image)
    Then it does not go to the brain: headless agy has no documented image
      input here, and handing it a file path would need the file tools
      that stay locked
    And the existing vision ladder answers it, as the one named exception,
      until a real agy image task is verified on the owner's machine

  Scenario: Explicit local-model features keep their promise
    Given a feature whose screen promises an explicitly chosen local model
      (source preview, local Mains feedback, flashcard selection, chunk
      tagging)
    Then it stays local even when the brain is on; its brain template is
      registered but not wired until its consent wording changes

  Scenario: Agent chat and mod building stay on ACP
    Given agent chat (app_action tool) or building a mod (hand_in_mod)
    Then they keep their existing ACP agent route with locked own-tools;
      the registry names them so every AI feature has one door

  Scenario: The connect card says study material goes to Google
    Given a fresh install opening Settings, AI accounts and chats
    Then the Antigravity connect card says that, once switched on, the
      study material AI features work on goes to Google through
      Antigravity on the owner's own account

  Scenario: No-key YouTube feed relevance is checked by the brain in one task
    Given the brain is switched on and the no-key starter feed has kept
      study-looking videos by its deterministic title check
    When the feed loads
    Then one batched lecture_task asks Antigravity which of those videos
      actually teach a UPSC student, and only those stay
    And when the brain is off or cannot answer, the deterministic check
      alone decides, plainly, with no other AI used instead

  Scenario: Topper comparison evaluation runs as the topper_eval brain task
    Given the brain is switched on and the owner asks to evaluate their
      answer against named toppers' answers to the same question
    Then the topper_eval task runs through BrainProvider and the result
      is labelled Powered by Antigravity, never a predicted UPSC mark
    And with the brain off it stops with a clear connect message instead
      of quietly using another AI
