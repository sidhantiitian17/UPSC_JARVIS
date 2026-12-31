Feature: Background agent tasks through the owner's Antigravity plan
  Google's terms (section 6) permit the unmodified Antigravity harness in
  headless mode and forbid repurposing it as a raw model proxy. So background
  jobs are handed to agy as whole agent tasks; JARVIS never runs its own
  token-by-token loop over it, and never reads or stores a token. Bare-model
  work stays on the Gemini key, Ollama or OmniRoute.

  Scenario: A named job runs headless as one whole agent task
    Given the owner signed in to Antigravity, passed the lock test and switched it on
    When a background job such as answer analysis, video relevance or concept explanation runs
    Then agy starts with the fixed arguments -p <task> --output-format json and no shell
    And the task text comes only from that job's named template plus its JSON input
    And it runs in an empty folder with the sanitized environment, so no key or token is passed
    And the structured result is schema-validated before anything uses it

  Scenario: Usage is checked before the job starts
    Given the Google plan reports what is left through agy usage --json
    When every reported limit is used up, or usage cannot be read
    Then the job does not start
    And the owner gets a clear fallback message naming the other AI routes

  Scenario: One background task at a time
    Given two background jobs are asked for together
    Then they queue and only one agy task runs at any moment

  Scenario: Bounded, and a bad answer is discarded
    Given agy hangs, prints too much, exits with an error, or answers off-schema
    Then the run is ended at its time or output limit
    And the answer is discarded, never shown as it came
    And the fallback route, when one is given, produces the result instead

  Scenario: Not ready means fallback, not a silent failure
    Given Antigravity is signed out, too old, untested or switched off
    Then no agy task starts and the fallback message says what to do

  Scenario: The owner can see whose plan is working
    Given the Google plan row, the Antigravity card or the Antigravity chat is on screen
    Then it carries the label "Powered by Antigravity"
