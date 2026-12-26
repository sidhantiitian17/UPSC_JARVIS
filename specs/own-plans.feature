Feature: The agent answers through the owner's own AI plan
  The owner may have Claude and ChatGPT plans, each with its own sign-in. The company's own
  command line app, installed and signed in by the owner, answers for that plan. This is for the
  owner's own computer until each company's terms for other users are settled.

  Scenario: Switched off unless this computer opts in
    Given the data folder has no file named own-plans.txt
    Then no plan is listed, none can be chosen or started, and nothing is looked for on this computer

  Scenario: Connecting a plan
    Given the owner has installed the company's app
    When the owner opens the plans in Settings
    Then the app shows which program it found, and starts it only after the owner chooses it
    And a program with another file name is refused
    And a program or a search folder on another computer is refused without looking at it
    And the app asks that program for its version and whether it is signed in, and nothing else

  Scenario: Signing in
    When the owner chooses to sign in
    Then the company's own sign-in opens in its own window
    And this app never sees, asks for or keeps a password, code or token
    And the plans can belong to different email addresses, or to one

  Scenario: A sign-in that is billed by use
    Given the program is signed in with an API key
    Then the plan is not used, and the owner is told why
    And keys in this app's own environment never reach the program

  Scenario: Answering a message
    Given the owner chose a plan and accepted the text of what is sent
    When the owner sends a message
    Then the program gets only the messages prepared for it, on its input, in an empty temporary folder
    And it gets no tools of its own, and an answer from a program that has tools or used one is refused
    And its answer is only a choice of this app's actions, with the same taps, log and undo as any AI
    And the folder is deleted afterwards

  Scenario: What the consent says
    Then it names the company, the program and what the program adds by itself
    And choosing another model of the same plan needs no new consent
    And another company needs its own, and gets earlier messages only when the owner says so

  Scenario: Offline, stop and limits
    Then nothing is started while the offline switch is on or study AI is off
    And stopping the agent ends a program that is still answering
    And a used-up plan, or a sign-in that ended, is said in plain words and never retried by itself
    And another AI is never used in its place without the owner's choice

  Scenario: Google
    Then the Antigravity CLI is not offered as an AI here, because Google's terms forbid using it as a
      raw model behind another program's agent loop

  Scenario: Only when asked
    Then a plan answers messages the owner sends, and is never used for suggestions, briefs or mods
