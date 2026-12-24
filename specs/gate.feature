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

  Scenario: The gate mixes new source-text blanks and checked earlier review
    Given earlier source-checked questions exist for the same syllabus nodes
    Then up to approximately 20 percent may come from checked earlier material
    And interleaved bank questions are marked as such and keep their own source
    And application-style items are not scored without separate review

  Scenario: The quiz is never blocked by the cloud
    Given every LLM provider fails
    Then an offline fill-in-the-blank quiz is built from the same range
    And its questions are marked as fallback and carry the verbatim sentence they came from

  Scenario: A bad question can be reported
    Given a question in a gate
    When the owner reports it
    Then it is excluded from this gate and every future gate
    And the report is stored for the evaluation harness

  Scenario: The gate is built once per session
    Given a gate already exists for a session
    When it is requested again
    Then the same questions are returned and the model is not called

  Scenario: Scored questions do not use the student's private context pack
    Given the owner has weak nodes and recent mistakes
    Then the deterministic recall builder does not send those details to a model

  Scenario: Configured online providers cannot receive a reading range or profile
    Given an online provider has a key and a local model is unavailable
    When the owner ends a reading session and opens its recall gate
    Then no online provider receives the passage or personal study profile
    And locally sourced offline questions remain available
    And the application neither caches nor queues private AI prompts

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
    And model-written free-form or application questions require a separate reviewed practice mode
