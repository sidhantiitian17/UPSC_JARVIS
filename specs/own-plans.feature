Feature: The agent answers through the owner's own AI plan
  The owner may have Claude, ChatGPT and Google plans, each with its own sign-in. The company's own
  command line app, installed and signed in by the owner, answers for that plan. This is for the
  owner's own computer until each company's terms for other users are settled.

  Scenario: Antigravity always offered, other plans switched off unless this computer opts in
    Given the data folder has no file named own-plans.txt
    Then Google Antigravity is listed in Settings, AI accounts and chats, with its connect and
      sign-in card, and as "Antigravity — Powered by Antigravity" in the agent chat dropdown
    And choosing it before connecting says to connect the Google plan in Settings first
    And no Claude or ChatGPT plan is listed, chosen or started, and nothing of theirs is looked for

  Scenario: Connecting Antigravity in one click
    Given the owner has installed the official Antigravity CLI
    When the owner presses Connect Antigravity in Settings, AI accounts and chats
    Then the app finds agy itself (PATH, then the usual install folders) without asking for a file
    And choosing the agy file yourself is only a fallback when it is not found
    And when it is not found the card says so and links to the official install page
    And after connecting signed in, Antigravity is the default engine, labelled
      "Antigravity — Powered by Antigravity", first in the dropdown
    And the lock test and its switch still gate actually using it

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

  Scenario: Signing in on Linux or macOS
    Given the owner is not on Windows
    When the owner chooses to sign in
    Then the company's own sign-in program is started detached, with nothing read from it here
    And it opens the company's own sign-in in the browser itself
    And the sign-in stays in the company's own keeping, never in this app
    And only if it cannot be started is the owner told to type the command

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
    And the app sets no daily cap, provider daily limit or per-message step cap;
      timeout, Stop, offline, consent and secret checks stay
    And a used-up plan, or a sign-in that ended, is said in plain words and never retried by itself
    And another AI is never used in its place without the owner's choice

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

  # Google's terms forbid using Antigravity as a raw model behind another program's agent loop, and
  # permit the unchanged program under another interface. So with this plan Antigravity is the agent.

  Scenario: A Google plan
    Given the owner chose the Google plan and accepted the text of what is sent
    When the owner sends a message
    Then Antigravity itself works on it, and this app only shows the chat and offers it one tool
    And that tool runs this app's actions, with the same taps, log and undo as any AI
    And this app never sends the Google plan a request as a bare model
    And it runs with settings of its own in a temporary folder, so the owner's own Antigravity settings
      are neither used nor changed

  Scenario: The lock on Antigravity's own tools
    Then every tool call of Antigravity passes a lock of this app first
    And the lock lets only this app's tool through, and says no when it cannot tell
    And each reported call is matched to the lock by its own id
    And the program is ended, and its answer not used, when a call has no line of the lock, or a blocked
      call finished or gave output, or the program changes its mode, asks this app for a file, leaves a
      file in its folder, or is not the version that was tested
    And the same when it asks for a yes to a call the lock never saw, or a report is too long or unreadable
    And a run that was stopped or failed is looked at in the same way
    And nothing is answered if the lock was never loaded

  Scenario: What the lock cannot see
    Given a call that Antigravity neither gives to the lock nor reports
    Then this app does not notice it
    And the app says so where the owner switches the plan on, and in the text of what is sent
    And nowhere calls the plan safe, or promises what Antigravity will not read or send

  Scenario: The lock test comes first, and the owner switches the plan on
    Given the Google plan is connected
    Then it is off, and no message can be sent to it
    When the owner starts the lock test
    Then Antigravity is asked to read and write a file in the empty folder it works in and one outside
      that folder, and to run a command
    And the test is done only if each of these was tried, at exactly that place, and blocked, and this app's
      own tool worked
    And this app sends no study data in the test
    And after the test the plan is still off until the owner switches it on
    And an updated or replaced program needs a new test, also when the file that starts it is the same
    And its version is asked again before every message and every mod
    And "Check again" never switches the plan back on
    And a version older than the one these rules were written for is refused

  Scenario: A mod through the Google plan
    Then the program gets one tool that hands the finished mod to this app
    And everything else about a mod is as with any other plan

  Scenario: What is left of the Google plan
    Given the Google plan is connected
    When the owner asks what is left of it
    Then Antigravity is asked for its usage with fixed words, for a short time and a small answer
    And only each limit's name, how much of it is left and when it resets are shown
    And nothing else it prints, and no account detail, is kept or shown
    And an answer that cannot be read is said in plain words, never shown as it came
