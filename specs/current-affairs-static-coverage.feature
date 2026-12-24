Feature: Inspect existing static study evidence only for owner-confirmed syllabus links
  Scenario: Owner reviews a linked headline
    Given one confirmed syllabus node and local recorded study sessions
    When the owner reviews the saved link
    Then the actual static coverage aggregate is displayed for that exact node with descendants
    And directly tagged completed or skipped session counts remain separate from verified coverage
    And missing targets and zero verified evidence are explicit, with no claim of understanding
    And suggested nodes and private notes receive no coverage evidence

  Scenario: Overlapping parent and child tags cannot inflate evidence
    Given the same completed source-checked session is tagged to a parent and several descendants
    When the owner reviews a confirmed parent node
    Then the session counts once and each document page contributes its best retained weight once
    And an unchecked session contributes no verified evidence
    And target allocation across overlapping tags is not reported as a deduplicated percentage
