Feature: Recall gate question generation
  After a reading session the app builds a recall gate from the range that was read.
  Every question is grounded in that text and validated before the owner ever sees it.

  Scenario: Gate size adapts to the range and stays between 10 and 30
    Given a finished session
    When the gate is built
    Then it has between 10 and 30 questions
    And a larger range or a gate penalty raises the number, never beyond 30

  Scenario: Questions are spread across the whole range that was read
    Given a range with more usable sentences than the gate needs
    When the gate is built
    Then questions come from every part of the range, in reading order
    And the same session always chooses the same sentences

  Scenario: Every generated question is grounded in the range
    Given the model returns questions for the range
    Then each stored question has a source chunk inside the session's range
    And a source quote that is a verbatim substring of that chunk
    And questions that fail validation are discarded and never stored

  Scenario: Validation rejects malformed questions
    Given a question with a fabricated quote, a quote outside the range, duplicate options,
      the wrong number of options, an answer index outside the options, or a repeated stem
    Then it is discarded with the reason recorded in the response

  Scenario: The gate mixes the pages read, due cards and application questions
    When a gate is built for a full range
    Then about 70 percent of the check is source-text questions from the pages just read
    And about 20 percent is offered as related due review cards
    And about 10 percent is application questions on the pages just read
    And only the questions from the pages read are scored against the pass mark
    And the gate says how each part counts

  Scenario: Due cards are interleaved between scored questions, presentation only
    Given a gate with a due-card target above zero
    Then optional due-review slots are spread between the scored questions
    And answering, rating or skipping one changes no gate score, XP or coverage
    And a slot never appears before the first scored answer is shown

  Scenario: Same-subject due cards fill a related shortage
    Given fewer exact-tag due cards than the due target
    Then due cards from earlier finished reading under the same subject fill the gap
    And they are labelled as same-subject fill, after every exact-tag card
    And due cards from another subject, or with no current tag, are never offered

  Scenario: Application preparation retries once at the gate and labels each kind
    Given writing application questions failed while the session was still running
    When the gate opens over the same range
    Then the model is asked once more before blanks fill the part
    And every shown question is labelled application or source-text blank, not scored

  Scenario: Application questions need an exact quote and a passing check
    Given a study AI is allowed and wrote application questions from the range
    Then each kept question names one chunk in the range and stores an exact quote from it
    And a second request that sees the source and the options, but not the key, picked the same option
    And a question that fails either step is never shown
    And changed source text hides the question instead of grading it

  Scenario: Application questions fall back to blanks
    Given study AI is off, unavailable or wrote no question that passed
    Then the application part is filled with source-text blanks that the scored part does not use
    And the gate says that they are blanks and why

  Scenario: Application questions never delay or change the scored gate
    When application questions are still being prepared
    Then the scored gate opens at once and can be finished without them
    And answering, reporting or ignoring one changes no score, XP, coverage, streak or review card

  Scenario: Application questions are prepared before the timer ends
    Given a focus block is near its end while a reading session is running
    Then the app starts writing application questions from the pages opened so far
    And no question is shown before the session ends
    And those outside the final range are dropped when the end bookmark is set

  Scenario: Application questions are private study history
    Then deleting study history or the library removes them
    And a study backup keeps them

  Scenario: The quiz is never blocked by the cloud
    Given every LLM provider fails
    Then an offline fill-in-the-blank quiz is built from the same range
    And its questions are marked as fallback and carry the verbatim sentence they came from

  Scenario: A bad question can be reported
    Given a question in a gate
    When the owner reports it
    Then it is excluded from this gate and every future gate
    And the owner is told whether the rest is rescored or has become practice only
    And the report is stored for the evaluation harness

  Scenario: The gate is built once per session
    Given a gate already exists for a session
    When it is requested again
    Then the same questions are returned and the model is not called

  Scenario: Scored questions do not use the student's private context pack
    Given the owner has weak nodes and recent mistakes
    Then the deterministic recall builder does not send those details to a model

  Scenario: Online providers receive a reading range only with the study AI consent
    Given an online provider has a key and online study AI has not been accepted
    When the owner ends a reading session and opens its recall gate
    Then no online provider receives the passage or personal study profile
    And locally sourced offline questions remain available
    When the owner has accepted online study AI
    Then only the application part may send passages from the range
    And the application question writer also sends the Brain Context Pack, while its blind checker and the scored gate stay profile-free
    And a failed request is not queued

  Scenario: Offline cloze preserves its exact answer span and source identity
    Given a source sentence contains the same term more than once or spans a line break
    And candidate distractors can vary only in case
    When the offline gate blanks the selected occurrence
    Then only that occurrence is removed and the quote comes verbatim from the actual source chunk
    And four options are distinct without relying on case

  Scenario: Scored recall is deterministic and independent of a model answer key
    Given a local model is configured, even if its proposed key contradicts its own real citation
    When a fresh scored recall check is built
    Then it uses exact source-span blanks and computes answer keys locally
    And the model is not called for scored recall
    And model-written application questions stay in their own unscored part

  Scenario: Questions ask for more than numbers
    Given a reading with names, terms, reasons and numbers
    When the gate is built
    Then the blanks are spread over the types of answer that the text offers
    And numbers are not asked for in most questions when other types are available
    And the text of chapter and section headings, chapter numbers and page numbers are never asked for

  Scenario: Wrong options are of the same type as the answer
    Then every wrong option comes from the pages read and has the same type as the answer
    And a year is offered beside years, a percentage beside percentages and a name beside names
    And no option is shown elsewhere in the question, and none is part of another option
    And every option can follow a printed "a" or "an" before the blank, by sound and not first letter

  Scenario: One dense page gets a gate
    Given a reading that starts and ends on one page of dense text
    When the gate is built
    Then it holds questions made from that page
    And long sentences may be asked about in separate parts, never twice in the same words
    And fewer than 10 questions are practice only, as for any short reading

  Scenario: Article exceptions do not leak into unrelated words
    Then a horse and a house keep their h sound
    And an onerous task differs from a one-time task
