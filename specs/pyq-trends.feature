Feature: PYQ weightage trends and Direction Drift Alert
  The owner compares study time with the topics in the local Prelims GS-I sample.
  Subject shares include only questions with owner-accepted tags, not a claim about official weightage.

  Scenario: Weightage per subject and year
    Given accepted PYQ tags
    Then each subject shows its question count per year and its share of all tagged questions
    And a question with several accepted tags splits its weight equally between them
    And suggested and rejected tags are not counted

  Scenario: The chart says how much of the corpus is tagged
    Then the response shows tagged questions, questions with text and the tagged percentage

  Scenario: Direction Drift Alert compares weightage with verified time
    Given enough tagged questions and enough verified minutes in the last 28 days
    Then a subject with a large weightage share but much less than half of that share in time is flagged as under-served
    And a subject with most of the time but little weightage is flagged as heavily studied

  Scenario: No alert without enough data
    Given fewer than 30 tagged questions or fewer than 120 verified minutes
    Then the dashboard says there is not enough data yet and raises no alert

  Scenario: Alerts are supportive
    Then the alert text suggests a next step and never uses shaming words

  Scenario: Tagged coverage uses the same eligible corpus for both counts
    Given readable and untagged Prelims GS-I questions
    And accepted tags for missing text, failed parses, CSAT, Mains and Optional questions
    Then only readable non-failed Prelims GS-I rows contribute to either count
    And the chart is labelled as a local sample, not official weightage
