Feature: Three looks for the whole app
  The owner chose these on 27 December 2026: Graphite, a complete black Graphite and Kaanch in light.
  The two earlier palettes are gone. The UPSC emblem and the academy's photos stay on the owner's PC.

  # The looks
  Scenario: The app opens in Graphite
    Given no look was ever chosen
    When the app starts
    Then it is shown in the soft dark Graphite look

  Scenario Outline: One click changes the look
    When the owner clicks "<name>" in Settings, "Look of the app"
    Then the whole app uses it at once and still does after a restart
    And the font and text size stay as the owner set them

    Examples:
      | name            |
      | Graphite        |
      | Graphite, black |
      | Kaanch          |

  Scenario: A look saved by an earlier version
    Given the saved look is one of the two removed palettes, or own colours made for them
    When the new version reads it
    Then the app opens in Graphite with the same font and text size
    And "undo" still brings the owner's own colours back

  Scenario: The look words are checked in both languages
    Then the "Look of the app" words are in the central English/Hindi catalogue check
    And every English line has a Hindi line with the same placeholders

  Scenario: Text stays readable
    Then text, links and status colours reach 4.5 to 1 on every surface of every look

  Scenario: Mods follow the look
    Given a mod reads the app's colours
    Then it gets those of the look in use, and "light" only for Kaanch

  # Emblem and photos
  Scenario: The pictures come from the owner's PC
    Given the folder "look" in the app's own data folder holds the emblem and the photos
    Then Today shows them behind the content
    And every other screen opens with a band of the photo and the emblem, which scrolls away with the page
    And with a book or a web page open, on a single question and in distraction-free mode there are none

  Scenario: Adding the pictures
    Given a picture is missing
    Then "Look of the app" in Settings says which one
    When the owner clicks "Add logo and photos" and picks the files
    Then they are copied on this PC and show at once, without a restart
    And a file that could not be used is named
    And a picture put into the folder by hand shows when the window comes to the front again

  Scenario: Pictures bundled in the owner's own package
    Given a package the owner built for himself carries the emblem and the photos beside the app
    And the app's own data folder holds none of them
    Then the bundled pictures show, and a picture the owner picks later replaces the bundled one
    And the picture files are never committed to the repository

  Scenario: Without the pictures
    Given the folder is missing, or a file is too large or not a picture
    Then every look is complete without them: its own light lies behind every screen, never one flat colour

  # The window
  Scenario: Mac-style window buttons
    Then close, minimise and full size are three round buttons in the top left corner
    And they work from the keyboard, have names, and stay reachable above every screen
    And the window can be moved by its top edge

  Scenario: Today starts with the next step
    Then the next step, the plan, the verified minutes and the level are on the first screen
    And everything else follows below in the same order as before
