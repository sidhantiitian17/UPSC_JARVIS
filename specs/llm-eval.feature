Feature: LLM golden evaluation harness
  Prompt templates are tested against golden fixtures so a prompt or model change that
  makes output worse is caught before it reaches the study loop.

  Scenario: A golden case passes only when output is schema-valid and its checks hold
    Given a golden case with a JSON schema and checks
    When the model output is valid and satisfies every check
    Then the case passes

  Scenario: Invalid or failing output is reported with the reason
    Given a golden case
    When the output is not valid JSON, breaks the schema, or fails a check
    Then the case fails and the report states which check failed

  Scenario: A generated MCQ must quote its source verbatim
    Given the sample task "gate_mcq" and a source passage
    When the model returns a question whose source_quote is not a verbatim substring of the passage
    Then the case fails with "source_quote is not verbatim"

  Scenario: The correct option must be one of the options
    Given a gate_mcq output whose answer_index is outside the options
    Then the case fails

  Scenario: Reports summarise pass rate and are reproducible offline
    Given fixtures and a scripted provider
    When the harness runs with no network
    Then it prints a Markdown report with pass rate per task
    And live providers are used only when explicitly requested

  Scenario: Eval runs never touch the real ledger or cache
    Given the harness uses an in-memory database
    Then the owner's data directory is untouched

  Scenario: Frozen source question-answer evaluation is separate from MCQ generation
    Given 30 answerable and 10 unanswerable synthetic source questions and separately stored labels
    When one model receives only each question and passage via LLMClient in an isolated trial
    Then a correct citation with a wrong answer still fails
    And an answer unsupported by its designated source span fails even when its text is correct
    And answerable recall, exact evidence, abstention, validity and operational metrics are reported separately
    And scripted replay results do not count as inference quality or the 50-question human MCQ gate

  Scenario: A frozen harder source-QA diagnostic measures evidence and abstention independently
    Given separate inputs and keyed labels for 64 invented questions, including 24 without sufficient evidence
    When a single explicitly selected local model or an offline scripted control runs the fixed set
    Then exact answers, preregistered normalized variants, exact citations and unsupported answers are counted separately
    And conflicting scopes, copied instructions and missing arithmetic operands cannot be treated as support
    And the passage and question are the only case data sent to the model, without IDs or oracle labels
    And no benchmark is presented as external or UPSC accuracy

  Scenario: A golden case must name the prompt version its task actually sends
    Given a golden case whose prompt_version differs from the task's declared version
    When the harness runs the case
    Then the case fails with a prompt_version mismatch and no provider is called
    And every checked-in golden case names its task's declared version

  Scenario: Prompt text cannot change silently
    Given the checked-in prompt manifest with a hash per task
    When a prompt template, schema or prompt_version changes
    Then the offline manifest test fails until the manifest is regenerated
    And live-provider evaluation runs only on a schedule or manual dispatch, never as a pull-request gate

  Scenario: Synthetic route goldens grade the evidence presented by existing study features
    Given fictional book passages and publisher summaries with separate expected results
    When scripted replies reach Ask Jarvis, the news digest and the news quiz through their study routes
    Then accepted text or the scored answer must match the independently specified source and quote
    And a schema-valid reply with a changed fact or a cross-source quotation is rejected
    And abstention shows source passages, publisher summaries, or a rules-built quiz without generated facts
    And fixture labels never enter the provider request
    And these offline replays are not included in scheduled evaluation or model quality scores
