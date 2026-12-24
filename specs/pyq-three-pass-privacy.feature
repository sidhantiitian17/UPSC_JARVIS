Feature: Three-pass plans obey private study retention and strict backups
  Scenario: An owner saves a linked three-pass analysis
    Then study history counts both the practice attempts and the plan
    And its private analysis and source-linked records are deleted with study history
    And deleting the library removes source-linked plans while independent PYQ practice survives
  Scenario: A v17 study archive contains the plan
    Then a strict local backup preserves the plan and private analysis exactly in the restored database
    And the original remains unchanged
    And a genuine v16 archive is refused without partial output, rather than silently upgraded
