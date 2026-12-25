Feature: A practice question from a topic the owner studied
  A generated question is always marked as generated. It is never shown as a UPSC question.

  Scenario: Pick a studied topic
    Given finished study sessions with syllabus topics
    When the owner opens the question generator
    Then every studied topic is offered, latest first, also when its syllabus entry is not reviewed yet
    And the headlines that the owner linked to that topic are offered with it
    And opening the generator reviews no syllabus entry

  Scenario: Without AI
    Given study AI is switched off
    When the owner asks for a question
    Then a template question names the topic and, if chosen, the linked headline
    And nothing is sent to any model
    And the reason is shown

  Scenario: With AI
    Given study AI may be used
    When the owner asks for a question
    Then the model gets the topic, its place in the syllabus, the directive, the marks and the headline title
    And the Brain Context Pack (exam, today's plan, weak nodes, mistake types) so the question fits the student
    And no headline link or article text
    And its question is used only if it carries the directive and adds no number that was not given
    And otherwise the template is used and the app says why

  Scenario: Save it
    When the owner saves the text after reading or editing it
    Then the bank keeps it as generated, with the topic, the method and the headline it came from
    And without the confirmation nothing is saved
