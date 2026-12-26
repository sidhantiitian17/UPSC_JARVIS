Feature: Ask a doubt by voice or typing, get a hint first, then an answer in simple Hinglish
  A panel on Study, under Ask Jarvis. The answer is always the one Ask Jarvis would give from the owner's own
  books. AI may only word a hint and reword the checked sentences. Typing, hints and passages work without a
  microphone and with AI off.

  # Speaking
  Scenario: The doubt is recorded only after consent and is written down on this computer
    Given offline speech is set up on this computer
    When the owner allows the microphone for one doubt and records up to 60 seconds
    Then the recording is turned into text by the offline model and then thrown away
    And the text lands in an editable box, labelled as an estimate
    And nothing is searched or sent until the owner presses a button
    And the next recording asks for consent again

  Scenario Outline: The recording ends and nothing is kept
    Given a doubt is being recorded or written down
    When <event>
    Then the microphone is released, the speech program is stopped and no text arrives
    Examples:
      | event |
      | the window loses focus or closes |
      | the owner cancels |
      | the owner leaves Study |
      | a recall check starts |

  Scenario: The microphone is limited to this panel
    Given the app is on another screen, or speech is switched off
    When a recording for a doubt is requested
    Then it is refused before the microphone opens
    And only one speech program runs at a time, shared with interview practice
    And the language is one of auto, Hindi or English and nothing else

  Scenario: Speech is not set up
    Given the offline speech model is missing or switched off
    Then there is no record button
    And the panel says speech is not set up on this computer and that typing works

  # Hint first
  Scenario: A hint without AI
    Given the books cover the doubt and AI is off
    When the owner asks for a hint
    Then the hint names the book, page and paragraph to open
    And shows one line of it with the names, numbers and key words that are not in the doubt left blank
    And the passage itself is not sent to the panel
    And nothing is saved

  Scenario: An AI hint is checked before it is shown
    Given AI is on
    When the owner asks for a hint
    Then one or two short Hinglish sentences are shown and labelled as an AI hint
    But a hint with a number, a name, a yes or no, or a key word of the passage that is not in the doubt is thrown away
    And the hint without AI is shown instead

  Scenario: A doubt in everyday Hinglish finds the page
    When the owner asks "yaar mujhe samajh nahi aa raha ki money bill aur finance bill mein kya farak hai"
    Then the search looks for money bills and finance bills, not for the everyday words

  Scenario: A doubt in another script or wording is searched once in English
    Given the search with the owner's own words finds nothing strong and AI is on
    Then the AI is asked once for up to six English search terms
    And each term must stand for a word that is in the doubt, so that an answer cannot slip in as a search term
    And the owner sees what was searched for
    And with AI off the panel says to try the English term

  Scenario: The books do not cover the doubt
    Then the panel says so and gives no hint
    And at most the closest page is named, as a page that may not answer it

  # Full answer
  Scenario: The full answer comes after the hint
    Given a hint is shown
    When the owner presses "Show full answer"
    Then the question goes to Ask Jarvis and is saved in the same list of earlier questions
    And skipping the hint is possible but is not the main button

  Scenario: Each checked sentence is reworded in simple Hinglish
    Given AI is on and the answer has sentences that the books back
    Then each is shown in Hinglish with the book's sentence, its exact quote and its place beside it
    And the page can be opened from there
    And it is labelled as AI wording that was checked only for numbers, names and "not"

  Scenario Outline: A rewording that changes the facts is not shown
    Given the AI <fault>
    Then the original sentence is shown instead
    Examples:
      | fault |
      | drops or adds a "not" |
      | changes, adds or reorders a number |
      | drops or adds a name |
      | writes something far shorter or longer |
      | leaves the sentence out |

  Scenario: AI is off or finds nothing
    Then the passages are shown exactly as Ask Jarvis shows them, with the reason

  # Reading aloud
  Scenario: The hint or answer is read aloud on this computer
    Given the computer has its own Hindi or English voice
    When the owner presses "Read aloud"
    Then only a voice that works on this computer is used, Hindi first, then Indian English, then English
    And it stops on "Stop reading", when the panel closes or when the owner leaves the screen
    And without such a voice the panel says so and shows no button

  # Protection
  Scenario: The panel is locked during recall
    Given a recall gate is locking notes, or a focus block has just ended
    Then the panel, its hint and its answer are hidden, as in Ask Jarvis
