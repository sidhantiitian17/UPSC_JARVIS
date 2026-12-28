Feature: Interview panel room
  A full-screen room where an invented board sits. The interview itself is a phone call with the owner's own
  agent. A small server between them says who is asking and hands over the result. The app never hears the
  call, so the lips follow the words of the question and not the voice.

  # The room
  Scenario: One member asks
    When a new question arrives for a member of the board
    Then only that member's lips move, for about as long as the words take
    And the others look at them, and the question can be read on the screen

  Scenario: No wrong member ever talks
    When the signal is missing, unknown or older than its question takes
    Then the panel is shown listening

  Scenario: Leaving
    When the owner presses Escape or Leave
    Then the room closes, full screen ends and the app asks the server nothing more

  Scenario: The room without any connection
    Then the owner can look at the panel with sample questions, and nothing leaves the PC

  Scenario: Less motion
    Given the PC asks for reduced motion
    Then only lips and eyelids move

  Scenario: Lifelike people
    When the room opens on a PC that can show 3D
    Then five photo-like people sit there, and the screen says that they are invented and made by AI

  Scenario: No 3D
    When the PC has no 3D, or its graphics driver takes 3D away
    Then the drawn panel sits there and follows the same call

  # The connection
  Scenario: Nothing is sent before consent
    Given a server address and its code are saved
    When the owner has not accepted the notice for this address and these lines
    Then preparing, asking and fetching are refused and no request is made

  Scenario: Only what the interview needs
    When the owner prepares an interview
    Then the server gets the ticked profile lines, the topics, the choices, the board and the rubric
    And nothing else about the owner, and a changed line needs a new consent

  Scenario Outline: The board speaks the chosen language
    Given the owner chose <language> for the interview
    When the owner prepares an interview
    Then the rules sent to the server say how the board speaks in that language,
      greeting included, and that the question sent for the lips is written the same way
    And Hinglish means Hindi in Roman letters mixed naturally with English terms,
      never a score cut for the candidate mixing languages
    Examples:
      | language |
      | follow   |
      | english  |
      | hindi    |
      | hinglish |

  Scenario Outline: A switch stops it
    Given <switch>
    Then no request is made
    Examples:
      | switch                   |
      | the offline switch is on |
      | AI is switched off       |
      | the code is removed      |

  Scenario: The address is the owner's and stays the owner's
    Then it must be https without a user, query or fragment
    And a redirect is not followed and the code goes only into the header

  # The result
  Scenario: The result is a stranger's text
    When a result arrives that does not fit its schema, or is too large
    Then it is refused and nothing is saved

  Scenario: The owner checks before saving
    When a result fits
    Then the owner can correct the written words, and the scores are shown as practice scores of the agent
    And saving keeps the result and its answers on this PC, and can start the app's own scores

  Scenario: Deleting from the server
    When the owner presses delete, or saves with "also delete there" ticked
    Then the server is asked to delete everything about this interview, and the screen says whether it did
  Scenario: Authored scoring opt-in text follows the locale
    Given the interview room's catalogue is checked by the desktop EN and HI parity suite
    When the owner reads a retrieved result in Hindi
    Then the optional scoring checkbox refers to Settings in Hindi and is not checked automatically
    And the retrieved question and answer are unchanged, and nothing is saved automatically

  Scenario: Validate interview setup timestamp offsets before saving
    Given a coverage update or preparation assessment includes an ISO timestamp
    When its signed time offset has hours above 23 or minutes above 59
    Then reject the setup and identify the field
    And preserve valid offsets of either sign and UTC timestamps
