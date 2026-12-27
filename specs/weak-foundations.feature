Feature: Weak-foundation finder
  A wrong answer often comes from an earlier topic that is not firm yet. The app names that topic, says how
  sure it can be, and says what to read first. It works with AI off, and never says more than "probably".

  # Links between topics
  Scenario: Drafted links ship with the app
    Given the shipped syllabus
    Then every drafted link joins two topics that exist, with one short reason
    And no topic needs itself, nothing is listed twice and no chain of links comes back to its start
    And the file is part of the Windows package like the other package data

  Scenario: A syllabus that does not have a linked topic
    Given a custom or smaller syllabus
    Then links to topics it does not have are left out and the rest still work

  Scenario Outline: The owner decides about a suggested link
    Given a suggested link that the owner has not looked at
    When the owner chooses to <choice>
    Then the link is <state> and undo brings back the suggestion
    Examples:
      | choice  | state                          |
      | confirm | confirmed                      |
      | reject  | not used for any answer        |

  Scenario: The owner adds a link
    When the owner links a topic to an earlier one
    Then it is used like a confirmed link and marked as their own, and undo removes it
    But a link that exists, that joins a topic to itself or to a topic around it, or that would close a loop
    is refused with the reason
    And confirming or undoing is refused in the same way when it would close a loop

  Scenario: Decisions are the owner's data
    Then they are listed in the privacy panel, deleted only there, and kept in study backups
    And they change no coverage, topic score or session

  # Finding the weak topic
  Scenario: The Money Bill example
    Given a wrong answer on how Parliament conducts business
    And 1 of 5 answers right on the structure of Parliament in the last 90 days
    Then the app says "Probably shaky" with that topic and "1 of 5 right"
    And it shows why the two are linked and that the link is a suggestion

  Scenario Outline: What the answers allow the app to say
    Given <answers> on the earlier topic and everything inside it in the last 90 days
    Then the earlier topic is <verdict>
    Examples:
      | answers                          | verdict  |
      | 3 or more, under 60 percent right | shaky    |
      | fewer than 3                     | untested |
      | 3 or more, 60 percent or better  | steady   |

  Scenario: One question answered many times
    Given the same card was answered five times
    Then only its latest answer counts

  Scenario: No answers on exactly that topic
    Then the answers of the wider topic around it are counted, and the text says so
    But the answers on the topic of the wrong question itself, or of a whole paper, are not used for this

  Scenario: Order and overall sentence
    Then shaky topics come first with the lowest share on top, then untested ones by closeness, then steady ones
    And with only untested topics it says there are not enough answers and names the one to check first
    And when all are steady it says the gap is probably in this topic itself

  Scenario: A topic without links of its own
    Then the links of the nearest topic around it are used, and the text says so

  Scenario: What to read first
    Then the first one or two topics show a passage from the owner's own books, preferring pages of a session
    tagged with that topic
    And when no passage fits well enough it says that no matching passage was found in the owner's books

  # Never a hint
  Scenario Outline: Nothing is shown before a wrong answer
    Given <case>
    Then the request is refused
    Examples:
      | case                                                          |
      | a past question that was never answered wrong                 |
      | a past question that is open in a timed attempt or mini-mock  |
      | a review question that is due and not answered yet            |
      | a review question that was never answered wrong               |
      | a recall check that is not finished, was skipped or was all right |

  Scenario: The excerpt stays out of a review
    Given a wrong answer in a review, where later cards may come from the same page
    Then the book and page are named but no text of the page is shown

  Scenario: A question without a topic
    Then the app says that the question has no topic yet and what to do about it

  # Screens
  Scenario: The result sits under a wrong answer
    When a past question, a finished recall check or a review has a wrong answer
    Then one line shows the result and opens to the reasons, the counts, the links and the pages
    And if it cannot load, a short note appears and the screen works as before
    And before a wrong answer nothing is requested

  Scenario: Reviewing the links
    Given the link review on the Syllabus screen
    Then links can be filtered by paper or text, with the ones not decided yet first
    And each can be confirmed, rejected or undone, and a new one can be added
