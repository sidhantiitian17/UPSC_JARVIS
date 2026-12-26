Feature: Draft micro-themes, concepts and thinkers
  A finer breakdown is offered as a draft, so that the owner can check it node by node.

  Scenario: Drafts hang under existing nodes
    When the syllabus files are generated
    Then GS I to IV topics have micro-themes, and Sociology has concept and thinker nodes
    And Prelims subjects, CSAT and Essay have micro-themes
    And no earlier node id or title changes

  Scenario: Drafts never pass as official or reviewed
    Then every added node has source "draft" and reviewed false
    But the headings of Prelims, CSAT and Essay are UPSC's own words and have source "official"

  Scenario: A draft for an unknown parent or with a clashing id is refused
    When the draft file names a parent that does not exist, or repeats an id
    Then generation fails and names it

  Scenario: Shipped files match the generator
    Then generating again gives exactly the shipped GS and Sociology files
