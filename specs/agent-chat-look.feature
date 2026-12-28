Feature: The Agent chat is a calm place to talk
  The owner asked for a chat that feels like a premium desktop chat. What the agent may do does not change:
  specs/agent-control.feature still decides every action, card and consent.

  Scenario: A new chat
    Given no message was sent yet
    Then a greeting, the message box and a few questions the app can answer without AI are in the middle
    And a tap on one sends exactly the words that the chat then shows

  Scenario: Reading an answer
    Given an AI answered with headings, lists, a table or code
    Then the answer is set as text in one column with a comfortable line length
    And code has its own copy button, and the whole answer can be copied
    And web addresses in an answer are shown as text and open nothing
    And an answer of the app itself is shown letter for letter

  Scenario: What the agent did
    Then each step is one row with its result and opens for its details
    And Undo stays on the row, and the details of an answer without AI are open from the start

  Scenario: The message box
    Then it grows with the text and holds attach, the choice of AI, the settings link and Send
    And while an answer is on its way Send is replaced by Stop agent
    And after a stop the same place offers Start agent
    And what is sent to which AI is still agreed to beside the message box, before anything is sent

  Scenario: Ask again
    Given the last answer changed nothing in the app and waits for nothing
    Then Ask again sends the same words once more
    And after a step that changed something the button is not offered

  Scenario: Saved chats
    Then they are listed under the day of their last message, with search
    And the list can be hidden, and stays hidden after a restart
    And in a small window it opens over the chat and closes when a chat is picked
    And while it lies over the chat, Tab cannot reach the covered chat behind it
    And closing it, by a pick or by Esc, puts the keyboard back on the saved-chats button

  Scenario: A table that does not fit its heading
    Given an AI answer has a table row with more cells than its heading
    Then every cell is shown, none is dropped
    And a paragraph after the table that holds a "|" stays a paragraph

  Scenario: Long chats
    Given an answer longer than the window
    Then the owner's question moves to the top, so the answer is read from its start
    And a button brings the newest message back when the owner has scrolled away

  Scenario: Every look and both languages
    Then text is readable in Graphite, black Graphite and Kaanch, also without the owner's pictures
    And every word of the app's own on this screen is in English and Hindi

  Scenario: The picture is the whole page
    Given the owner's academy photo is added
    Then in Graphite, black Graphite and Kaanch the photo covers the whole Agent screen
    And no flat band of sky or ground is left above or below it in Kaanch
    And the main building stands behind the chat, not behind the list of saved chats

  Scenario: Small words stay readable on the photo
    Then the status line, day headings, Working and Answered by lines are at least 4.5 to 1
      against the brightest part of the photo in every look
    And the edges of the starter buttons and step rows can be seen on the photo

  Scenario: Full screen and zoom
    Given the Agent chat is open
    Then the full screen button fills the screen and Esc brings the window back
    And the photo, message box and Send stay usable at 75, 125, 150 and 200 percent zoom

  Scenario: A shortcut never silently includes an attachment or repeats an effect
    When a file is waiting or the AI changes
    Then only the composer can send the next message
    And Ask again is absent after an effect, an action step or an attached message
