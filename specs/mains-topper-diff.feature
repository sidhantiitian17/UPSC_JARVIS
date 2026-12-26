Feature: M7.9 Topper-diff persistent private library
  Scenario: Save an authorized copy locally and compare paragraph and word differences
    Given I have a submitted Mains answer
    When I upload my own or authorized-for-private-use PDF or image copy
    And I attest I have the rights and it is not a paywalled or scraped copy
    Then the copy is stored only in my local library and survives restart
    And I can see paragraph-level and word-level differences against my submitted answer
    And no score, grade, verified-topper label or external sharing is produced
  Scenario: Rights gate refuses unattested or paywalled/scraped copies
    When I upload without the rights attestation, or declare a paywalled/scraped source,
    or send a URL instead of file bytes
    Then nothing is stored
  Scenario: Saved private annotation
    Given a saved copy and my submitted answer
    When I write a comparison annotation and restart
    Then the annotation is still there, and deleting the copy deletes it too
