Feature: Mains coach remainders (M7.13 diagram suggestion, M7.15 essay flow, M7.16 ethics decision rubric)
  Scenario: Suggest a diagram template from the question's intent
    Given the diagram trainer (existing SVG interface; the M7.18 Excalidraw editor is not present)
    When the learner describes what the answer must show (sequence, dimensions, comparison, chronology)
    Then the matching template is suggested with a reason and can be applied
    And the timed sketch practice still works on the suggested template

  Scenario: Join essay brainstorm, outline, draft, check and rewrite
    Given brainstorm notes and an outline from the essay studio
    When the learner adds a draft and a rewrite and checks the flow
    Then each stage reports structural status and the next step, without any grade

  Scenario: Apply a decision rubric to an ethics case
    Given a case with stakeholders, dilemma, options, decision and trade-offs
    When the learner requests the rubric
    Then each criterion reports met, missing or unreviewed from completeness plus self-checks
    And no numeric score is produced
