Feature: A daily news digest worth 35 minutes
  WU-P06-430..436: Built from the headlines and publisher summaries already saved on this device.
  No article page is opened. Rules always work; AI is asked only when the owner presses its button.

  Scenario: Choose the day
    Given saved headlines on several days
    When I open the digest without choosing a date
    Then the newest day (IST) that has headlines is shown
    And the ten most relevant stories of that day are marked as the 35-minute brief

  Scenario: Merge near-duplicate headlines
    Given two publishers carry almost the same headline on one day
    Then one story is shown with every original headline and link under it
    But headlines with different numbers, different names or opposite verdicts stay apart
    And the same number written with Indian digit grouping or a trailing decimal zero is the same number
    And no saved headline is changed or removed

  Scenario: Score relevance with rules
    Given saved headlines and a loaded syllabus
    Then every story has a relevance from 0 to 4 with a reason that names the words or topic behind it
    And a story I linked to a syllabus topic is always 4
    And greetings, sports results and entertainment without a syllabus theme are 0

  Scenario: Let a model refine the digest on request
    Given study AI is allowed and I press "Improve with AI"
    Then a model may give its own relevance, topic suggestions and up to three summary lines
    And the rule score stays visible beside the AI score
    And a story I linked myself stays 4
    And everything the model wrote is marked as generated

  Scenario: Summarise only text the app has
    Given a story with a publisher summary
    Then a generated line is kept only with an exact quote from that summary behind it
    And lines with other numbers, names or claims are left out
    Given a story with only a headline
    Then no summary is requested or shown

  Scenario: AI is off or fails
    Given study AI is off, offline or without a model
    When I open the digest or press "Improve with AI"
    Then nothing is sent and the rule scores, merged stories and publisher summaries are shown with the reason
    And an AI result for a headline whose text changed since is ignored

  Scenario: Suggested topics wait for the owner
    Given a story whose words match a syllabus topic
    Then the topic is only suggested
    When I accept it
    Then it is saved as my study link
    And no syllabus topic is marked as reviewed

  Scenario: Read the static topic first
    Given a story I linked to a topic with no verified reading or less than 30 percent of its page target
    Then the story says to read that static topic first
    And it offers the best matching page of my own books when there is one

  Scenario: Weekly list of news topics with weak static coverage
    Given headlines of the last seven days linked to topics
    Then topics with weak static coverage are listed with their number of headlines, most first
    And the number of relevant stories without a linked topic is shown instead of guessed topics

  Scenario: The newspaper timer shows relevant items first
    Given a reading window over mixed headlines
    Then relevant items come first and the others wait behind "Show all"
    And when nothing is relevant everything is shown

  Scenario: A daily quiz with exact source quotes
    Given a day with enough saved text
    When I start the quiz
    Then ten questions are made from exact words of saved headlines and summaries when the saved corpus allows it
    And no answer is sent before I submit
    When I submit
    Then every question shows the exact source sentence, its headline link and a practice score
    And the finished quiz of that day survives a restart

  Scenario: A quiet day tops up to ten from older saved news
    Given this day alone makes fewer than ten questions
    When I start the quiz
    Then questions from the previous seven days fill the gap first
    And questions from the previous thirty days fill any gap that remains
    And every question says its kind and which of those pools it came from
    But when the whole thirty days still make fewer than ten, the quiz says plainly how many it could make

  Scenario: Match a summary to its headline
    Given saved summaries whose words clearly belong to one saved headline
    When I start the quiz
    Then a headline-match question shows the exact summary and offers saved headlines as options
    And its answer is that headline, shown with the exact source after I submit

  Scenario: A model may only choose blanks for the quiz
    Given I ask for AI help with the quiz
    Then the model picks sentences, blanks and wrong options
    But a question is dropped unless its sentence stands word for word in the saved text and holds the blank once
    And the answer always comes from the saved text, never from the model
    And an AI-chosen question is never labelled verified

  Scenario: Group the stories like a newspaper
    WU-P06-480. The order is Polity & Governance, Economy, International Relations, Environment, Science & Tech,
    Social issues, Security, History & Culture, Other.
    Given saved headlines of one day
    When I open the digest with study AI on or off
    Then rules put every story under exactly one newspaper topic
    And a story without any known word is under Other
    And the most relevant story comes first inside its topic

  Scenario: Skim a story as a small snapshot
    WU-P06-480 and WU-P06-481.
    Given a story with a publisher summary
    Then its card shows the headline, up to three short lines, the source and the link
    And every line has an exact quote from the saved text behind it
    And without a model the lines are sentences of the saved text itself, cut with "…" when they are long
    And reasons, merged headlines and suggested topics wait behind "Details"
    Given a story with only a headline
    Then the card shows no lines

  Scenario: Highlight keywords that are in the text
    WU-P06-480 and WU-P06-481.
    Given a story that names people, places, schemes, acts, bodies, figures or syllabus terms
    Then up to twelve of them are highlighted
    And code finds them in the saved text, so every keyword stands there letter for letter
    And a word that only a model wrote is never highlighted
    And it works with AI off

  Scenario: Make a snapshot of an article I am reading
    WU-P06-482. The app never opens the link itself.
    Given I paste the text of an article from any newspaper with its https link and date
    When I press "Make snapshot"
    Then I get the same card: headline, up to three lines with exact quotes, keywords, source and link
    And it stands under its newspaper topic on that date, marked as pasted by me
    And the snapshot and the link are saved, but not the article text
    And pasting the same link again for that date replaces its snapshot
    And I can remove a snapshot

  Scenario: Study AI for a pasted article
    WU-P06-482.
    Given I paste an article
    Then no model is asked unless I tick "Let study AI write the lines"
    And with study AI off, offline or without a model nothing is sent and exact sentences are used with the reason
    And a line of the model is kept only with an exact quote from the article behind it

  Scenario: Delete it
    When I delete current affairs in the privacy panel
    Then AI results, daily quizzes and pasted snapshots are removed too
    And AI results are left out of study backups

  Scenario: Ambiguous numeric punctuation keeps stories separate
    Then normalize only complete decimal numbers and valid Indian or western grouping
    And do not collapse malformed groups, lists or dotted dates into a different quantity
    And keep leading decimals and negative amounts distinct from positive whole numbers
