Feature: Topper's answers, organised by topper, rank and year
  Links to Mains answer copies that coaching institutes and toppers have published. The app keeps an index,
  never the PDFs. The copies come from institute test series, not from UPSC's own exam booklets.

  # Finding a topper
  Scenario: Browse the index without a download
    Given a fresh install with no internet
    When I open Topper's answers in Mains
    Then I see toppers with rank and year, newest year first and best rank first
    And the page says where the index comes from, its date, its licence and that the PDFs belong to their publishers
    And it says that these are test series copies, not the booklets from the UPSC exam

  Scenario: Search and filter
    When I search by name, or filter by year, rank, paper, optional subject or institute
    Then only toppers with a matching copy are listed, with how many of their copies match

  Scenario: One topper, one place
    Given an index that spells one person in two ways with the same rank and year
    Then their copies are together under one topper
    And two people with the same name but another rank or year stay apart

  Scenario: Every copy has the same kind of name
    Then a copy is called "<topper> · AIR <rank> · CSE <year> · <paper>", with "copy 2" when there are several
    And a rank or year that nobody gives is called "rank not given" or "year not given", never guessed

  # Official ranks: a quiet detail, never a gate
  Scenario: The rank and name are on UPSC's list
    Given UPSC's result list for that year has the same person at that rank
    Then a small note says it matches UPSC's list, with a link to that list
  Scenario: The index has the year wrong
    Given the same name stands at that rank in exactly one other year of UPSC's lists
    Then the copy is filed under UPSC's year and a note says what the index had
  Scenario: Not matched
    Given no match, or no official list in the app for that year
    Then the copy is listed in the same order as any other, with the rank its source gives
    And a small neutral note says it was not matched to UPSC's list
  Scenario: Only exam facts
    Then the app holds only the name and rank of the people in its index from UPSC's lists
    And no marks, roll number, category or disability detail
    And a topper who is new in a downloaded index is called not compared, never not matched

  # Opening
  Scenario: Open a copy at its publisher
    When I open a copy, or a question in it
    Then my own browser opens the publisher's page, at the right PDF page where the link allows it
    And the page number is shown beside the link, because some sites ignore it
  Scenario: A link that no longer works
    Given the index knows that the publisher no longer serves a file
    Then the copy says so with the date and is not offered as an ordinary open link
    When I check a link myself
    Then one small request goes to that publisher and the result is shown as it is
    And an address that is not a known publisher in the index is never contacted

  # Question search
  Scenario: Get the question search once
    When I ask for the question search, with its size shown
    Then the index files are downloaded, checked against their published size and checksum, and only then used
    And a failed or cancelled download leaves the old index working
  Scenario: Find topper answers for the question I am practising
    Given the question search is on this computer
    When I pick a question I have practised, or paste one
    Then I see the same or similar questions with the toppers who answered them and the page
    And "same question" is said only for a very close match
    And the page says that question text was read by software and can hold mistakes

  # My own copies
  Scenario: Keep a copy for my own study
    When I save a copy to my list
    Then it stays in my list with its name, and nothing is downloaded
    When I have downloaded its PDF from the publisher and add it
    Then the app keeps a file and a Library book with the copy's name
  Scenario: The PDF is already in my Library
    When I add a PDF that is already a Library book
    Then the copy is tied to that book, with its text and place as they were
    And the book still opens, also when its own file had been moved or deleted
  Scenario: Compare with my own answer
    Given a saved copy with its PDF and one submitted answer of mine
    When I compare them
    Then my answer is beside the PDF page, and I can turn pages
    And there is no mark and nothing is sent anywhere
  Scenario: Privacy
    Then my saved list is in the privacy panel with its count, and deleting it leaves the Library alone
  Scenario: The offline switch
    Given the offline switch is on
    Then no link is checked and no index is downloaded, and the app says why
    And browsing, my saved list and an index already here still work
    When the switch goes on during a download
    Then the download stops and the old index stays in use
