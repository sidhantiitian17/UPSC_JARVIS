Feature: Find PYQ tools by study intent

  Scenario: All existing tools are visible in labelled groups
    Given the owner opens PYQ Lab
    Then Explore contains the explorer and original booklet checker
    And Practice contains the practice lab with original papers, private custom mocks, sectional mini-mocks, the statement count trainer and CSAT
    And Analysis contains Trap Lab, Bouncer set, attempt strategy and practice insights
    And Import dataset remains a separate action with its existing visibility and busy rules
    And navigation does not change any tool name, workflow or data request

  Scenario: Study groups stay usable in a narrow workspace and by keyboard
    Given the workspace may be narrow or wide
    Then tool groups stack when their content area is too narrow to show them side by side
    And no tool is hidden in an overflow menu
    And Tab follows the visible group order with a visible focus indicator
    And Enter opens the focused tool
