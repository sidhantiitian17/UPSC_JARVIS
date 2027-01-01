Feature: The YouTube home that JARVIS prepares
  In place of YouTube's own home there is one short list, chosen for today's study. Video titles and
  descriptions are data from outside: they are never followed as instructions.

  Scenario: Build the feed from today's study
    Given a YouTube search key, an allowed channel, Study AI and a plan for today
    When the feed is prepared
    Then only allowed channels are searched, for today's plan topics or else the weakest subjects
    And at most six videos are shown, each with the topic and channel that explain why it is there

  Scenario: Leave out anything not clearly relevant
    Given an allowed channel with clickbait, a misleading title, an off-topic video and a live stream
    When the feed is prepared
    Then a video needs the topic's own phrase in its title and in its description, and a yes from Study AI
    And one word is enough only if few other subjects use it and the description names more of the topic
    And "Photography fundamentals and your rights" does not fit "Fundamental Rights"
    And each video is judged alone, so text in one description cannot approve another
    And everything else is left out

  Scenario: An empty feed is better than a doubtful video
    When AI is off, fails or answers "not sure", or the key, channels or plan are missing
    Then no unchecked video is shown and the page says why
    And with AI off nothing is sent to YouTube or to an AI

  Scenario: Shorts stay out unless the owner turned them on
    Given a relevant video of three minutes or less
    Then it is left out, and appears only while the owner's Shorts setting is on

  Scenario: The Shorts setting also holds when a video is opened
    Given the owner's Shorts setting is off
    When the owner or the bot opens a video by a result, the feed or its id
    Then the player reads its length and marks from the page while it is still hidden and locked
    And a Short, or a video whose length cannot be read, does not open and the app says why
    And the bot cannot open a video id as music, where no lecture gate applies

  Scenario: Turning Shorts off also holds for what is already open
    Given Shorts are on and a YouTube video is open in the player
    When the owner turns Shorts off
    Then the video is hidden and silent at once while its length is read again
    And a Short, or a video whose length cannot be read, is closed
    And a long lecture goes on with its approval, and songs are not touched
    And a relevance check or a search that began before the switch cannot let a Short in

  Scenario: The feed follows the owner's choices
    When a channel is no longer allowed or a topic is no longer in today's study
    Then its videos leave the feed at once, and yesterday's feed is never shown

  Scenario: Prepare by itself
    Given the owner read what is sent and turned on the daily feed
    And that text names the study topic, title and description as what the Study AI gets
    When YouTube is opened for the first time that day
    Then the feed is prepared once without asking, within the shared daily search limit

  Scenario: Open a video
    When I choose a video in the feed
    Then it opens in the JARVIS player, where the lecture gate still applies

  Scenario: Clear the feed while it is being prepared
    Given YouTube or Study AI has not answered yet
    When the owner clears the YouTube feed
    Then nothing more is sent, the late answer is dropped and the feed stays empty

  Scenario: The packaged app still has its feed and lecture routes
    Given the sidecar is frozen for Windows
    Then every drop-in module package is collected into the bundle
    And the packaged import check fails the build if a drop-in package is empty
    And a missing feed route is explained as a broken build, never shown as a raw "Not Found"

  Scenario: A starter feed needs no API key
    Given no YouTube search key, no allowed channel and no plan yet
    When the owner picks a starter topic such as Polity or Motivation
    Then the app searches YouTube's own results page in the player, with no key
    And the results are labelled unchecked, because JARVIS has not verified them
    And opening one still goes through the lecture gate

  Scenario: Suggested channels are only allowed by the owner
    Given the checked feed is empty
    Then a few well-known UPSC channels are suggested by name and handle
    And none is allowed until the owner chooses it, and the choice can be removed in the lecture desk
    And a handle the owner allowed in another letter case still matches the channel on the page

  Scenario: The feed is filled on open, with no key and no click first
    Given a fresh profile with no YouTube search key, no allowed channel and no plan
    When YouTube is opened
    Then a YouTube-style grid of study and motivation videos is already there
    And no "feed unavailable" or "add a key first" message blocks it
    And the checked feed stays an optional extra, never a condition for opening YouTube

  Scenario: Distracting and irrelevant videos stay out of the starter feed
    Given YouTube search answers mix lectures with pranks, vlogs, comedy, gaming and songs
    When the starter feed is built without a brain relevance check
    Then only titles that plainly name a study subject, UPSC preparation or motivation are kept
    And Shorts-length videos stay out while the owner's Shorts setting is off

  Scenario: A feed video plays on click
    Given a video in the feed and the owner's Shorts setting is off
    When the owner clicks it
    Then it opens visible and playing in the app, with no extra approval step
    And a Short, or a video whose length cannot be read, still does not open

  Scenario: A YouTube redirect does not break opening a video
    Given YouTube redirects the watch or search address on its way in
    When the owner clicks a video or the feed searches
    Then the video still opens, or the app says plainly that it did not
    And no raw ERR_FAILED error is ever shown or thrown to the page
