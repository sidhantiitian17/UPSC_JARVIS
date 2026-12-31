Feature: Focus Browser bookmarks
  Important UPSC websites open in one click, and the owner can keep
  their own bookmarks next to them.

  Scenario: Preset bookmarks open in one click
    Given the Focus Browser study web tab
    When I click the "UPSC" bookmark
    Then https://upsc.gov.in opens in the focus browser

  Scenario: Presets cover the important official sites
    Then bookmarks exist for UPSC, PIB, NCERT, PRS Legislative,
      India Code, e-Gazette and the Economic Survey

  Scenario: Owner adds and removes a bookmark
    Given a study URL in the address box
    When I save it as a bookmark
    Then it appears in the bookmark bar and survives a restart
    When I remove it
    Then it is gone from the bookmark bar and from storage

  Scenario: Only public HTTPS bookmarks are saved
    Given a non-HTTPS or credential-bearing URL
    When I try to save it as a bookmark
    Then nothing is saved
