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

  Scenario: Direction comparison has stronger provenance than the legacy inventory chart
    Given the existing weightage chart remains a descriptive accepted-tag inventory
    When the direction report is requested
    Then unique readable owner-keyed local GS-I questions must have exact accepted reciprocal microtheme links
    And all mapped links must be present in the intact current ontology roster with a subject ancestor
    And each question splits one unit across its distinct subjects; ambiguous locator rows are excluded
    And unknown or partially stale mappings do not contribute to a subject
    And local/readable/duplicate/eligible/tagged/missing and tagged-year denominators are explicit

  Scenario: Direction comparison has explicit time scope and abstention
    Given completed checked-pass gate receipts in the last 28 days, including the current instant
    Then positive bounded recorded focused seconds are split across distinct structurally linked subjects
    And a session with any absent or unmappable tag remains entirely unmapped
    And session tags may have been assigned automatically or manually, not endorsed by current semantic review
    And no alert is produced without an intact roster, at least 30 mapped questions across at least three years
    And at least 80 percent of eligible questions tagged, 120 mapped minutes, and 80 percent of checked time mapped
    And malformed checked timestamps or in-window duration values block alerts
    And thresholds use unrounded values; displayed percentages are rounded
    And output is a historical local sample comparison, not predicted exam yield, mastery, or a target allocation
    And no plan, rating, study credit, network call, or model call is made by the report

  Scenario: Insights shows the accepted-tag inventory by year
    Given accepted PYQ tags
    When the owner opens Insights
    Then each subject shows its question count per year, total and share
    And the card says how many readable questions are tagged and calls it a local sample

  Scenario: Insights is honest when nothing is tagged or the inventory cannot be read
    Given no accepted PYQ tags
    Then the card says there are no accepted tags yet and shows no table
    And an unreadable response is reported as unavailable instead of as zero

  Scenario: Topic by year chart with a table view
    Given accepted tags on topics, micro-themes and subjects
    When the owner opens Insights
    Then each topic shows its question count per year as a shaded grid with the sample size
    And the owner can switch to a plain table of the same numbers
    And a micro-theme tag counts under its topic and a subject tag stays at its subject
    And with only subject-level tags the grid is by subject

  Scenario: Drift generalises to topic and micro-theme levels with independent abstention
    Given the subject-level direction comparison has enough evidence
    Then topic and micro-theme levels are reported alongside the subject level
    And each level carries its own tagged-question and mapped-time denominators
    And a level whose checked time is only tagged above that level abstains with no alerts
      even when another level alerts
    And topic level also counts questions tagged at topic level, which neither the
      reviewed-micro-theme sample nor the micro-theme level counts
    And each question and each session splits its unit across distinct nodes at that level
    And rows name their subject context and are capped, with the omitted count shown

  Scenario: Mains direction section is weighted by marks, not question count
    Given readable local Mains questions with positive marks and accepted reciprocal tags
      that resolve to a subject in the intact current ontology roster
    Then each subject shows its share of tagged Mains marks beside its share of
      mapped checked session time over the same 28 days
    And a question's marks split across its distinct subjects
    And questions without usable marks, duplicate locators, failed parses and
      partially stale tag sets do not contribute marks
    And the Mains section abstains independently under the same evidence thresholds
      as the Prelims levels, without affecting them
    And the section is a historical local sample, not official weightage, predicted
      marks, mastery, or a target allocation

  Scenario: Insights shows drift levels and the Mains section
    When the owner opens Insights
    Then the direction card can switch between subject, topic and micro-theme levels
    And each level shows its own message, evidence, alerts and table, including why
      it abstains when its own evidence is thin
    And a separate Mains marks-weighted section shows its message, evidence, alerts
      and subject table
