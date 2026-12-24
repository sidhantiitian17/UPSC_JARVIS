Feature: Syllabus coverage heatmap
  One view of every node, from verified pages against the owner's target.

  Scenario: Each node has a colour and a word
    When the owner opens the heatmap
    Then a node is green from 75 percent verified, amber from 40 percent and red below that
    And a node without a target is grey, because progress cannot be measured
    And each colour also has a letter and a legend entry, so colour is never the only sign

  Scenario: Details of one cell
    When the owner chooses a cell
    Then the full title, verified pages, target and status are shown as text
