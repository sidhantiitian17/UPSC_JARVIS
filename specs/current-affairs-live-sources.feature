Feature: Check chosen current-affairs sources without saving XML by hand
  WU-P06-370..376: Every source starts off. The owner opens the publisher terms and turns one on.
  Only titles, links, dates and the feed's own short summary are kept. No article page is opened.

  Scenario: A fresh install contacts nobody
    Given a new profile
    When the app starts, I ask for a check
    Then no network request is made and every source shows as off

  Scenario: Turn on one source after reading its terms
    Given a reviewed source with an approved publisher feed address and a publisher terms page
    When I turn it on without confirming the terms
    Then the change is refused
    When I confirm the terms
    Then only that source is checked

  Scenario: Be honest about sources that cannot be checked
    Given a source whose feed address or terms could not be confirmed on the publisher's own site
    Then it is listed as a manual link with the reason
    And it cannot be turned on

  Scenario: Fetch headlines
    Given a source that is on
    When I ask for a check with explicit one-shot consent
    Then new headlines appear in the digest marked as fetched from the publisher feed
    And the feed's own summary is shown as plain text of at most 500 characters

  Scenario: Refuse unsafe addresses
    Given a source that redirects to plain HTTP, another host, a custom port or a private address
    When it is checked
    Then the request is refused before any connection to that address
    And the refusal is shown on that source

  Scenario: Stay small and polite
    Given a source that is on
    When it is checked
    Then robots.txt is read first and a missing, malformed, disallowed or unreadable robots.txt stops the check
    And an unchanged feed is answered through its ETag without saving anything
    And temporary failures are retried twice with growing pauses, then wait longer before the next manual check
    And oversized, compressed or slow answers are refused

  Scenario: One broken source never blocks the others
    Given two sources that are on and one is failing
    When I ask for a check
    Then the working source is saved
    And each source shows its own last success and last error

  Scenario: Suggest bills for the bill tracker
    Given the PRS bill page is on
    When it is checked
    Then listed bills appear as suggestions and the tracker is unchanged
    And words from the same list row, such as a house or status, appear only as unconfirmed candidates
    When I confirm one suggestion
    Then it is saved as my bill observation with house and stage unknown
    And a dismissed suggestion does not come back

  Scenario: A changed bill status on the list is an unconfirmed notice
    Given a bill from the PRS list is in my tracker
    When a later check sees different status words in that bill's row
    Then an unconfirmed status-change notice shows the old and new words
    And my saved bill observation is not changed and the status is never called verified
    And dismissing the notice hides it until the status words change again

  Scenario: Show UPSC notices as unconfirmed until opened
    Given the UPSC What's New page is on
    When it is checked
    Then new notices are listed as unconfirmed and no deadline is guessed
    When I open one
    Then it is marked opened, not verified

  Scenario: Forget everything
    Given sources are on and a check is running
    When I delete the current-affairs data
    Then every source is off, fetched items are gone and the running check saves nothing
    And a restored backup also starts with every source off

  Scenario: Approval and consent are separate
    Given a source without exact approval for its ID and URL
    Then its Turn on button is unavailable and confirming terms cannot enable it
    And no saved grant can trigger an automatic check

  Scenario: Monthly exports keep the first origin
    Given a publisher headline at 18:31 UTC on December 31 and an offline import
    Then January in India shows both origins even after duplicates and summary eviction
    And the shared client offers no second refresh route

  Scenario: Only the addresses the owner approved can be switched on
    Given the owner approved PIB, PRS bills, RBI, Down To Earth and UPSC What's New
    Then only those exact addresses can be switched on
    And each stays off until the owner confirms its terms in the app

  Scenario: Papers that are a link only
    WU-P06-482. The terms of The Hindu and The Economic Times rule out collecting their feeds.
    Then both are listed as sources to open myself, with the reason
    And they cannot be turned on
    And a saved feed of either paper is refused

  Scenario: Official listing sources are headline-only and default off
    Given NITI Aayog, ISRO, MoEFCC, DST, Law Commission, Supreme Court, Economic Survey and Union Budget
    Then each is a slow listing-page check that starts off until the owner reads its terms and turns it on
    And only the headline, the date shown on the official listing and the official link are saved
    And no publisher summary or full text is saved, and no date is guessed for an undated item
    And Economic Survey and Union Budget are checked at most yearly, keyed by edition year
    And a 403, 429 or CAPTCHA answer stops the check with a wait; it is never worked around
    And a robots.txt that is not served (404) states no restriction, while a disallowing or malformed one stops the check
    And MEA is not checked automatically because no official feed could be confirmed; it stays a manual link
    And the DST sitemap is never read while its addresses point at another ministry
