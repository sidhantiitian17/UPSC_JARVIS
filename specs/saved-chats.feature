Feature: Chats with the agent stay in the app
  The app keeps the only full copy of every chat, with its documents, whichever model answers.
  A model gets only the part of a chat that the owner agreed to send to it.

  Scenario: A chat is there after a restart
    Given the owner has chatted with the agent
    When the app is closed and opened again
    Then the chat is in the list with its messages, what each step really did and which model answered
    And the next message in it continues the chat, with the same care about text the agent has read before

  Scenario: Many chats
    When the owner starts a new chat
    Then the new chat knows nothing of the others
    And chats can be searched by title and by message text, renamed, saved as a text file and deleted
    And a chat with nothing in it is not listed

  Scenario: A document in a chat
    When the owner attaches a PDF or text file of at most 10 MB
    Then the file is kept in the app and can be saved out again unchanged
    And its text goes to the model only with messages of that chat, never the rest of the library
    And the answer says when only some pages were read
    And a file without readable text, of another type or holding a saved key is refused with the reason
    And after the model has read it, every later change in that chat waits for the owner's tap

  Scenario: No AI, or AI not allowed
    Given the AI is off, offline or without consent
    When the owner sends a message with a file
    Then both are saved, nothing is sent, and the answer says that the file was not read

  Scenario: Changing the model inside a chat
    Given a chat that one AI has answered
    When the owner chooses an AI at another address
    Then the app says how many earlier messages and files the new one would get, and asks once
    And only the new message goes when the owner says no or was not asked
    And a yes counts only for the chat and the AI it was given for
    And a model on this computer gets the chat without a question, because nothing leaves

  Scenario: A file that no AI got
    Given a chat that an online AI has answered
    When a file is sent while the AI is off or does not answer
    Then the app asks before that file or the earlier part goes to any online AI, the same one included

  Scenario: Taking something back
    When the owner stops the agent, withdraws the consent, shares less or deletes private data or a book
    Then no online AI gets the earlier part of any chat until the owner is asked again in that chat
    And another setting, such as the daily limit, does not cut a chat

  Scenario: The consent text names files and earlier messages
    Then it names messages, replies and files of the open chat
    And a consent given to the older text does not count any more

  Scenario: What is never kept
    Then a message or reply that holds a saved key is replaced by a short note
    And a message that could not be answered goes back to the message box and is not saved
    And a chat deleted while a model is answering does not come back

  Scenario: Privacy and backup
    Then saved chats are their own category under Privacy, counted and deleted together with their files
    And they are part of study backups
    And deleting the library or the AI cache does not delete them, and the text there says so
