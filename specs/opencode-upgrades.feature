Feature: Ask the bot for a feature and let OpenCode build it
  The owner tells the agent "I want feature X". OpenCode, a separate open-source tool the owner installs,
  would write it in an OS-isolated throw-away workspace. In this build verified isolation is unavailable,
  so requests remain drafts. The future result may be a mod that goes through the normal
  permission flow. In developer mode it can be a change to the app's source that the owner reviews.
  The model may ask. Only the owner starts, checks, applies and rolls back.

  # --- being ready -----------------------------------------------------------------------------
  Scenario: OpenCode is detected, never bundled or downloaded
    Given OpenCode is not on this PC
    Then the panel says "not installed", how to install it, and that nothing was downloaded
    And a request is kept as a draft and nothing is claimed to have changed

  Scenario: The model is one the owner already set up
    Given the choices are the owner's router, a Gemini key, OmniRoute and the local model
    When none is chosen, its key is missing or study AI is off or offline
    Then a start is refused with that reason

  Scenario: No verified operating-system isolation means no execution
    Given the owner configured OpenCode, a model and developer mode
    And a verified non-admin, no-network, workspace-constrained OS broker is unavailable
    Then the request remains an inert draft with a reason and Start is unavailable
    And an exact owner confirmation cannot launch a subprocess or retrieve a model key
    And a legacy review or checked source job cannot run checks or apply to the live tree
    And existing draft/diff review and explicit rollback remain available

  # --- starting --------------------------------------------------------------------------------
  Scenario: Every start needs the owner's tap on the exact plan
    Given a drafted request
    Then the plan names the request, the program, the model's address and what is sent
    And starting without confirmation or with an old plan is refused
    And changing the model or the request makes the shown plan old

  Scenario: The agent can ask but not approve
    When the model asks for an app change, or claims the owner agreed
    Then only a waiting card appears and OpenCode does not run
    When the owner taps the card
    Then that tap saves exactly the request on the card
    And a start requires verified operating-system isolation separately

  # --- containment -----------------------------------------------------------------------------
  Scenario: OpenCode gets a small world
    When OpenCode runs
    Then its folder is a new temporary folder outside the app, its data and the live source
    And its environment holds one model key and no other saved key, token or data path
    And shell, web, sub-agents, plugins, sharing and paths outside its folder are denied in its settings
    And the request reaches it on standard input, never on a command line
    And the owner's own OpenCode settings and logins are not used

  Scenario: One at a time, with an end
    Given OpenCode is running
    Then a second start is refused
    When the owner cancels, stops the agent, turns AI off, or the time limit passes
    Then OpenCode and every program it started are ended and the request says cancelled or failed
    And its temporary folder is deleted

  Scenario: The app closed during a run
    Then the request says it failed because the app closed, and can be started again

  # --- a mod -----------------------------------------------------------------------------------
  Scenario: A request becomes a mod the owner can review
    When OpenCode writes a valid mod
    Then only its checked files are copied to the drop folder and nothing is installed or allowed
    And an existing mod with the same id is not overwritten
    And Mods shows it with the usual Install and permission steps

  Scenario: Changing an existing mod
    Given a mod the owner has
    When the request is to change that mod
    Then OpenCode starts from its files and the result is a newer version of the same mod
    And the earlier version stays available with the usual one-step way back

  Scenario: A mod that does not follow the rules
    When OpenCode writes a mod with a fault
    Then it gets the reason and one more try inside the same start
    And if the fault remains the request fails with the reason and the drop folder is unchanged

  # --- the app's source, developer mode only ---------------------------------------------------
  Scenario: Source changes need developer mode and a git checkout
    Given the app is packaged, is not a git checkout, or developer mode is off
    Then a source change is refused with that reason

  Scenario: The live source is never the workspace
    When a source change is requested
    Then OpenCode works on a copy of the committed source, without git data, and the live files are unchanged
    And the owner sees the exact diff

  Scenario: Files outside the reviewable scope
    When the result changes scripts, packages, workflows, hooks, migrations or settings files
    Then the request fails and names them

  Scenario: Checks run only after the diff was shown
    Given the future exact native isolation gate passed
    When the owner taps Run checks for that exact diff
    Then the repository's checks for the changed parts run only within verified isolation without a saved key
    And applying stays refused until they all pass

  Scenario: Apply and one-step rollback
    Given the checks passed
    When the owner taps Apply for that exact diff
    Then the live files get the diff, or nothing changes when it no longer fits
    When the owner taps Roll back
    Then the files are as before, unless they were edited since, which is refused without a change

  Scenario: Forgetting a request
    When the owner removes a finished request
    Then its text, its diff and its copy are deleted, and a mod it made stays in Mods
    And an applied change must be rolled back or kept knowingly first
