Feature: Explicitly verify one confirmed linked local source passage
  Scenario: The owner selects one confirmed linked passage
    Given an owner-confirmed headline-to-local-PDF chunk link
    When the owner requests exact local passage verification
    Then only the selected PDF edition and indexed span are checked
    And the bounded exact quote includes its edition hash, page and character offsets
    And no path, article inference, network call, model, rating or stored review is produced

  Scenario: Link or edition no longer matches
    Given unconfirmed, removed or changed source material
    When exact verification is requested
    Then verification stays pending without releasing a quote
