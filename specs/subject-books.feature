Feature: Read the same topic in another book of the subject with one click
  The owner keeps the main books of a subject together. One book is on screen at a time. The same topic in
  the others is found on this computer, without AI. AI is used only when the owner asks the bot.

  # The books of a subject
  Scenario: Put books together once
    Given the library has several books
    When the owner names a subject and ticks its books
    Then the books of that subject are kept in the chosen order
    And a book may belong to more than one subject
    And removing a book from the library takes it off the subject

  # Switching
  Scenario: The other book opens at the same topic
    Given a book of a subject is open
    When the owner picks another book of the subject from the dropdown
    Then that book fills the reader, at the paragraph that fits the page being read
    And no search, page number or AI is needed

  Scenario: The places are ready before they are asked for
    When the owner turns a page or scrolls to another part of it
    Then the places in the other books are looked up again in the background
    And the dropdown shows each book's page and the first words of the paragraph

  Scenario: Going back
    Given the owner switched from one book to another
    When the owner has stayed on the page where the second book opened, or the page beside it, and goes back
    Then the first book opens exactly where it was left
    But after reading on to another topic, the first book opens at that topic

  Scenario Outline: A book that cannot open at the topic says so
    Given <case>
    Then the dropdown says "<text>" and that book opens only where it was last read, on its own button
    Examples:
      | case | text |
      | the other book has nothing close to this page | This topic was not found here |
      | the other book is a scan whose text was not read yet | No text yet |

  Scenario: The topic may be another one
    Given a book has a page on something related, and it is not clear that it is the same topic
    Then the dropdown shows that page as "maybe"
    But when the signs are weaker still, it says "This topic was not found here"
    And the nearest page is offered under that name only, never as the topic itself

  Scenario: Several places fit
    Given a topic stands in more than one part of the other book
    Then the best one opens first
    And the next one is one press away

  Scenario: A Hindi book and an English book
    Then they are compared by common syllabus terms and numbers only
    And the place is always marked as "maybe"

  Scenario: Reading stays locked
    Given the focus time is over or a recall check is open
    Then books cannot be switched

  # The line menu
  Scenario: Selecting a line offers four things
    When the owner selects words on the page
    Then highlight, bookmark, doubt and ask are offered, and nothing else is added to the page

  Scenario: A bookmark on a line
    When the owner presses "Bookmark"
    Then the exact words, page and book edition are kept with one click
    And it can be opened again from the list of saved lines

  Scenario: A doubt stays open until it is understood
    When the owner saves a doubt on a line, with or without a question
    Then it is listed as open with its line
    When the owner marks it as understood
    Then it is no longer listed as open, and it can be opened again

  # Asking the bot
  Scenario: What do all the books say
    When the owner asks what the books of the subject say about this topic
    Then the passages that fit are taken from each book on this computer
    And only those passages and the question go to the AI the owner allowed in Settings
    And each point is shown with its book, page and exact words, and opens there
    And a point that its passage does not back is left out

  Scenario: Without AI
    Given study AI is off or not ready
    Then the passages of each book are shown with the reason, and nothing is sent

  Scenario: Ask about one line
    Given a line is selected
    When the owner asks about it
    Then a question written beside it gets a hint first, if there is one, and the answer on request
    And the line's own paragraph comes first and the other books after it
    And the answer can be kept with the doubt
