Feature: Read one study page inside Focus Browser
  Scenario: Open a study page
    When I explicitly open an HTTPS URL
    Then the page fits the reading pane in an isolated in-memory session
    And it has no app bridge, Node, popup window or permission access
    And closing or leaving destroys the view

  Scenario: Work with tabs
    Given a study page is open
    When I open a new tab, switch between tabs and close a tab
    Then each tab keeps its own page and only the active tab is shown
    And closing the active tab shows a neighbouring tab
    And bookmarks still open in one click

  Scenario: Links that leave the page open a new tab
    Given a study page is open
    When a link opens a new window or leads to another site
    Then it opens in a proper new tab and the current page stays as it was
    And links within the same site keep browsing in the same tab

  Scenario: Downloads are saved separately and listed
    Given a study page is open
    When I download a file from it
    Then the file is saved in the app's own downloads folder, never over an existing file
    And the Downloads list shows its name, where it went and its state
    And I can open it or show it in its folder from the list

  Scenario: PDFs open in the in-app viewer
    Given a study page links to a PDF
    When I open or download that PDF
    Then it is saved with my downloads and shown in the Downloads list
    And it opens in the PDF viewer inside the app, not a blank page or an outside app

  Scenario: Reject unsafe input
    When I submit a local or non-HTTPS address
    Then no page opens and I can correct the address

  Scenario: Watch a lecture without distractions
    When I submit a YouTube Shorts URL or navigate to one within a page
    Then no Shorts page remains open
    And YouTube Shorts links, home feeds and related videos are hidden but lectures remain visible

  Scenario: Refuse a Short that hides behind a watch address
    Given Shorts are off and no free break is running
    When I open a YouTube video by /watch, or the page moves to one, and check its relevance
    Then its length is read from the page, which is loaded once in full if it describes another video
    And a video of three minutes or less, marked as a Short or of unknown length stays locked
    And nothing about it is sent to the AI, and the app says why

  Scenario: Block ads without weakening isolation
    When a page requests an ad from DoubleClick
    Then Ghostery blocks it even if list refresh fails
    And I can pause ad filtering for incompatible sites without disabling Shorts protection

  Scenario: Spend a break
    When I start a five minute free browsing break
    Then I can open Shorts but not local addresses
    And the page closes after five minutes
    And I cannot spend another break for 25 minutes even if I quit and reopen the app
    And a study page I open just after the break ends stays open

  Scenario: Find and control a study video or song
    When I search YouTube or YouTube Music and open a result by video ID
    Then only YouTube lectures require approval before playback
    And Shorts, feeds and ads stay blocked in both players
    And leaving the screen keeps music playing with title, play, pause and next controls
    And stopping the player or closing the window destroys the guest

  Scenario: Reserve the YouTube home for study picks
    When I select YouTube
    Then an empty JARVIS feed slot appears instead of YouTube home
    And selecting YouTube Music removes the feed slot

  Scenario: Opt in to Shorts without opting in to distractions
    Given Shorts are off by default
    When I enable Shorts in Settings
    Then the same switch above the player is on and search can return Shorts
    And turning it off there hides Shorts in Settings and search again
    And opening a Short still requires lecture approval
    And Shorts stay off if the saved setting cannot be read

  Scenario: Stop at the end of a lecture
    When a YouTube lecture ends
    Then autoplay cannot advance to the next video
    And if the page still moves to another video, the player goes back to the chosen one, locked
    And Next works for music only, which may go on to the next song
    And the home feed, sidebar and end suggestions remain hidden
    But Music may advance to another song

  Scenario: Turning Shorts off reaches a study page that is already open
    Given I approved a Short in the Study web page while Shorts were on
    When I turn Shorts off
    Then the page closes
    And an approved long lecture stays open
    And a free break is left alone

  Scenario: Read or watch in full screen
    Given a study page, a lecture or a song is open
    When I choose Full screen
    Then the page fills the screen below one line with its name, my study timer and the way back
    And the page is not reloaded
    And Escape brings the app back, also when I last clicked inside the page
    And closing the page, the end of a break and going to another screen leave full screen
    And a recall gate still covers the page, and a lecture still needs its approval first
