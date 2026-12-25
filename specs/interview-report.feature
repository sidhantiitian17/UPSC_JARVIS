Feature: Private delivery coaching per practice question
  Scenario: Review a spoken answer after stopping the camera
    Given local speech analysis succeeded and calibrated camera samples are available
    When I open the coaching report
    Then I see a practice score across available delivery checks and advice
    And I see elapsed camera samples separately from whole-answer speech measures

  Scenario: Optional devices
    When either source is unavailable
    Then only measured checks count and missing sources are labelled
    And with neither source I get a rehearsal prompt instead of a fabricated score
    And changing questions or losing focus clears the measures

  Scenario: Optional content review alongside independent delivery measures
    Given a private draft or local transcript in the coaching report
    Then neither text is saved automatically
    When I explicitly save one answer and separately request its AI review
    Then the report shows its ContentScore range and evidence without changing delivery
    And changing the draft or discarding the transcript detaches its review
