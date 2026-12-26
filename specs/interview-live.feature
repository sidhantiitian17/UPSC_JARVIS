Feature: Live spoken interview
  The aspirant talks with an interviewer who listens and speaks. The interviewer is an engine behind one
  interface; the first engine is Google's Gemini Live, for the owner's own PC with the owner's own key.
  The interviewer never scores. A second model scores the saved words later, with the usual rubric.

  # Consent and switches
  Scenario: Live interview is off until the owner agrees
    Given a saved Gemini key
    When the owner has not accepted the live interview notice
    Then starting is refused and nothing is sent
    And the notice says that the voice goes to Google, may be used by Google and may be read by people on the free tier

  Scenario: The consent belongs to this notice and this data folder
    When the notice changes or a backup is opened in another folder
    Then the owner is asked again

  Scenario Outline: A switch stops it
    Given <switch>
    Then starting is refused with the reason
    And a running interview ends within a second and its microphone closes
    Examples:
      | switch                    |
      | the offline switch is on  |
      | AI is switched off        |
      | the consent is withdrawn  |
      | the Gemini key is removed |

  Scenario: The key stays in the engine
    Then the key is sent only in the header of the connection to Google
    And it is in no message, address, event, error, log or database row

  # The conversation
  Scenario: The microphone opens the connection
    When the owner presses the microphone button
    Then the interviewer greets and asks one question
    And the screen shows whose turn it is and that the microphone is on

  Scenario: Talking over the interviewer
    When the owner speaks while the interviewer is speaking
    Then the voice stops at once and what was not heard is not played

  Scenario Outline: The connection closes
    When <event>
    Then the connection to Google and the microphone are closed
    And the words so far are kept until the owner saves or discards them
    Examples:
      | event                                     |
      | the owner presses stop                    |
      | the owner leaves the interview screen     |
      | nobody has spoken for a minute            |
      | the chosen length is over                 |
      | the window is hidden or the PC is locked  |

  Scenario: Google ends the connection early
    Given Google says that this connection is about to end
    Then the interview goes on over a new connection from where it was

  Scenario: Words from the topic help the listener
    Given topics, profile lines or syllabus titles were chosen
    Then up to 100 of their terms are sent as custom vocabulary
    And if the model refuses that list, the interview goes on without it and the screen says so

  # After the interview
  Scenario: The owner corrects the transcript before it is scored
    When the interview has ended
    Then every question is shown with the words that were heard, which can be edited
    And nothing is saved or scored until the owner asks for it

  Scenario: Scoring runs after the interview and one answer at a time
    When the owner asks for scores
    Then the answers are saved as spoken and rated in the background through the study AI route
    And without study AI the word checks stay and the reason is shown

  Scenario: Mishearing does not lower the score
    Given an answer that was transcribed from speech
    Then the rater is told that odd words may be mishearings and must not lower a rating
    And words it takes for mishearings are listed apart from the facts to check
