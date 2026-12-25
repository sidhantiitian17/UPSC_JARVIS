Feature: Interview profile, likely questions and answer review
  The aspirant keeps a private profile (DAF), practises questions on each line and reviews the content of an
  answer. Every number is a practice score. Nothing here is a prediction or a UPSC mark.

  # Answer review and the score format shared with voice, camera and the coaching report
  Scenario: An answer is checked without AI
    Given a question and a typed or transcribed answer
    When the owner saves it for review
    Then code lists facts to check, balance, ethics and structure and quotes the answer where it can
    And nothing is sent to an AI and there is no score

  Scenario: The content score is a range from separate readings
    Given a model that rates facts, balance, ethics and structure
    When the owner asks for AI review
    Then the answer is rated in three separate requests
    And each criterion has a lowest, middle and highest value from 0 to 100
    And the result is labelled "practice score" and carries its format name and version
    And with fewer than two usable readings there is no score

  Scenario: Evidence is the aspirant's own words
    Given a reading quotes words that are not in the answer, states marks or calls a fact wrong
    Then that quote or comment is not shown
    And kept evidence gives the exact quote and its place in the answer
    And a doubted fact is only listed as something to check

  Scenario: AI is off or not available
    Given study AI is off, offline or has no usable model
    When the owner asks for AI review
    Then the code checks stay and the reason is shown
    And nothing is sent and there is no score

  # Profile
  Scenario: Save, change and delete the profile
    When the owner saves state, district, graduation, work, hobbies, service and cadre preferences
    Then they are on this PC after a restart
    And text that looks like an email, a web address, a phone or an identity number is refused
    When the owner deletes the profile
    Then the profile and the questions made from it are gone

  Scenario: Every profile line gets likely questions without AI
    Given a saved profile
    Then each line has questions that name the line and state no fact about it
    And they are called practice questions, not predictions

  Scenario: AI questions need the study AI consent
    Given a saved profile and only online models
    When online study AI has no accepted consent
    Then asking for AI questions sends nothing and says why
    When the consent is accepted and the owner asks
    Then only the profile lines are sent
    And a reply is kept only if it is one question on a known line and states no figure or ranking

  Scenario: Questions go when their line goes
    Given AI questions for a hobby
    When the owner removes that hobby
    Then its questions are no longer shown

  # Home-state facts
  Scenario: A home-state fact needs a source and the owner's tick
    When the owner saves a fact without a source
    Then it is shown as "needs a source" and cannot be ticked
    When a source is added
    Then it is shown as "not checked yet" until the owner ticks it
    And changing the fact or its source removes the tick
    And the app never adds a fact by itself; it lists what to look up

  # Opinions
  Scenario: Start an opinion from saved headlines
    Given one to three saved headlines
    When the owner starts an opinion
    Then without AI both sides are empty with a guiding question for each part
    And with AI both sides are drafted and the draft is marked "unverified"
    And figures that are not in the headlines are listed to check

  Scenario: A draft enters the opinion bank only after editing
    Given an AI draft
    When the owner tries to keep it unchanged
    Then it is refused
    When the owner rewrites the drafted parts and confirms
    Then it is saved in the private opinion bank and the draft keeps its headlines

  Scenario: Stern panel
    Given the classic rehearsal
    When the owner picks the "Stern" panel style
    Then the questions are challenging but never insulting
