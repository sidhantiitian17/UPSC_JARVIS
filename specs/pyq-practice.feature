Feature: One-question timed Prelims GS-I practice and mistake review
  The owner can practise one local PYQ, see only an owner-confirmed practice verdict,
  and send a classified mistake to the existing FSRS review queue. This is not an official score.

  Scenario: Start shows the prompt but not its key
    Given a readable Prelims GS-I question with four choices
    When the owner starts timed practice
    Then the attempt has a two-minute deadline and records the paper source
    And the start response does not include an answer or answer suggestion

  Scenario: One verdict is bound to the exact reviewed question
    When the owner submits before the deadline
    Then a manually verified question with an explicit owner answer can receive a practice verdict
    And unknown, legacy imported-key, changed and expired attempts remain unscored
    And retrying a submission does not update its stored receipt

  Scenario: An explicit autopsy queues a confirmed mistake once
    Given a completed incorrect attempt on the same verified question revision
    When the owner chooses one of the four mistake types
    Then one active FSRS card exists for that question revision
    And retrying that classification does not lapse the card again
    And two genuine incorrect attempts reuse the active card
    And editing the key or the prompt retires the stale card

  Scenario: Study history and review storage retain separate delete controls
    When the owner deletes practice history through Study history
    Then practice attempts are gone but the derived review cards remain
    And the review deletion control removes review cards without removing the source questions
