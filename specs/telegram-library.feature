Feature: Telegram library, channel finder and material inbox
  The owner's own Telegram account brings study files closer, but only what the owner saves enters the library.
  Text from channels and files is data. It never gives Jarvis an instruction.
  Phone nudges through a Telegram bot are a separate feature (M13.8) and are not part of this one.

  # Account
  Scenario: Sign in with the owner's own account
    Given the optional Telegram part is installed and the owner saved their own API ID and API hash
    When they enter their phone number and the code Telegram sends, and their two-step password if they use one
    Then the session is encrypted by the main process
    And the phone number, the code, the password and the session are never in the database, logs or backups
    And the page never receives the session
    And an unexpected error is logged by its type only, because its text may quote the account

  Scenario: The page asks for the sign-in itself
    When the page calls a sign-in, session or sign-out address through the general request bridge
    Then the main process refuses, however the address is written, and nothing reaches the sidecar
    And the real sign-in goes on

  Scenario: The computer cannot encrypt the session
    When encryption is unavailable
    Then the sign-in is undone and the owner is told why

  Scenario: Sign out
    When the owner signs out
    Then the session is ended at Telegram when it can be reached and always removed from this PC
    And chosen channels and waiting files are removed, and saved files stay

  Scenario: The offline switch stops Telegram (M16.6)
    Given the owner turned the offline switch on
    Then sign-in, channel checks, the channel finder, previews and file downloads are refused with a message saying the offline switch is on
    And no Telegram client is made or asked, and a queued download waits until the switch is turned off
    And signing out still forgets the session on this PC, without contacting Telegram to end it

  Scenario: The optional part is not installed
    Then the card says so in plain words and nothing else fails

  # Sync
  Scenario: Only new files are looked at
    Given chosen channels and file types
    When Jarvis checks a channel again
    Then it asks only for messages after the last one it saw

  Scenario: Telegram's limits are respected
    Then requests run one at a time with a random pause before each one
    And when Telegram asks for a wait, nothing is sent until all of it has passed, even after a restart

  Scenario: Protected content is skipped
    Given a channel or message that does not allow saving or forwarding
    Then its files are counted and never downloaded or previewed

  Scenario: Protected and self-deleting posts stay out of the channel check
    Given a found channel with posts that do not allow copying or that delete themselves
    Then those posts are dropped before the rules or an AI check read them, and only the others are used
    And a channel with no other posts is left out as protected

  # Channel finder
  Scenario: Find channels for a topic
    When the owner searches for a topic
    Then public channels are searched through the owner's own account
    And each result shows a reason, the subscriber count and the date of the last post
    And inactive, spammy, off-topic, piracy and paid-course-copy channels are left out and counted by reason
    And a doubtful channel is not shown

  Scenario: Jarvis never joins a channel
    When the owner adds a found channel
    Then its public posts are read without joining it
    And no part of the app can join a channel

  Scenario: An AI check can only remove a channel
    Given study AI is on
    Then a model may veto a channel that passed the rules, and can never bring one back
    And with study AI off nothing is sent and the rules alone decide

  # Material inbox
  Scenario: New files arrive as suggestions
    When a chosen channel posts a relevant file
    Then it appears with title, source, topic, size, preview and the reason it is relevant
    And it is not downloaded and not in the library
    And doubtful files, sold course material and commercial books are not shown, only counted

  Scenario: Save
    When the owner taps Save
    Then the file is downloaded into the library folder and enters the library through the folder import
    And a file that is not what its name says is refused

  Scenario: The owner changes their mind while a file is being saved
    When Cancel, Skip, removing the channel, deleting the data or signing out comes before the file is saved
    Then no file, unfinished file or import is left behind, and that decision stays
    And one that comes later finds the file saved as a whole

  Scenario: The channel changes a file after it was suggested
    Given the message now holds another document, name or size than the owner looked at
    When the owner previews or saves it
    Then nothing is saved or shown, and the new file is a fresh suggestion that says why
    And only a new Save, about the new file, downloads it

  Scenario: Skip teaches the filter
    Given the owner skipped several files about the same thing
    Then later files like them are held back
    And saving such files, or undoing a skip, teaches the opposite

  Scenario: The offline switch stops phone nudges (M16.6)
    Given phone nudges are on and the offline switch is on, or it cannot be checked
    Then no plan summary and no quiz poll is sent to Telegram
