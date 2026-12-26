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
    Then a plan answers messages the owner sends, and writes a mod the owner started with a tap
    And it is never used for suggestions or briefs

  Scenario: Two accounts of one company
    Given the first account of a company is connected
    When the owner adds a second account and gives it a name
    Then the company's program keeps that sign-in in a folder of its own, outside this app's data
    And the first account's sign-in is not touched, and neither account is in a study backup
    And both accounts are offered as separate choices, under the owner's name for the second

  Scenario: The owner picks the account
    Then a used-up limit never moves a message or a mod to the other account
    And the card says that a second account is not a way round a plan's limits
    And the other account needs its own yes, and gets earlier messages only when the owner says so

  Scenario: Removing the second account
    When the owner removes it
    Then the company's own sign-out runs for that account and its folder is deleted
    And the first account stays as it was
    And adding one again under the same name asks for everything afresh

  Scenario: A mod through the owner's plan
    Given the owner chose a plan as the AI that builds mods
    When the owner reads what is sent to which company and account, and taps to start
    Then the program gets the request, the mod guide, an example and that mod's files, and no study data
    And it has no tools: it returns text, and this app writes the files into a folder of its own
    And a mod the app refuses goes back with the reason, at most three requests in all
    And the mod waits in Mods until the owner installs and allows it

  Scenario: One tap is one mod run
    Then the start works once, and not after the request, the account, the old mod or a setting changed
    And Cancel, the offline switch and closing the app end the program
    And the progress bar shows the run like any other mod
    And a plan never changes the app's own source
