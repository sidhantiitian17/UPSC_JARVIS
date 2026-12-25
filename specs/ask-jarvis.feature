Feature: Ask a question and get an answer from your own books
  The app looks through the text of every book in the library. AI is optional: it may only word an answer
  from the passages that were found, and each sentence must point at words that are really in the book.

  # Finding passages
  Scenario: The best passages come from the whole library
    Given two books in the library and one of them explains money bills
    When the owner asks "What is a money bill?"
    Then the best passages are listed with book title, page and paragraph number
    And question words such as "what" and "is" do not decide what is found
    And a Hindi question finds Hindi text

  Scenario: Weak evidence is said plainly
    Given no book has the important words of the question
    When the owner asks it
    Then the result says the answer is not in the owner's books
    And nothing is sent to an AI
    And the closest passages, if any, are shown as closest passages and not as an answer

  Scenario: Matching syllabus topics and saved headlines are shown beside the answer
    Given a syllabus topic and a saved headline that match the question
    Then they are listed as related, with a note that a headline is not checked
    And they are never sent to the AI or used as evidence for the answer

  # Without AI
  Scenario: AI is off
    Given study AI is switched off, offline or has no usable model
    When the owner asks a question that the books cover
    Then the best passages are shown with the reason why there is no written answer
    And nothing is sent while AI is off or offline

  # With AI
  Scenario: Every sentence is checked against the stored text
    Given a model replies with sentences, each with a passage number and an exact quote
    Then a sentence is kept only when its quote is really in that stored passage
    And the numbers, names, negation and most of the words of the sentence are in the evidence
    And every other sentence is dropped and the owner is told how many were dropped
    And when nothing is left the passages are shown instead of an answer
    And the owner is told that this checks words, not whether the meaning is right

  Scenario: What is sent
    When a question goes to a model
    Then it gets the question, up to two earlier questions of the same chat with their answers, and the passages
    And no book title, file name, folder path, note or study profile
    And the passages are marked as data, so an instruction inside a book is not followed

  Scenario: Something changes while the model is thinking
    Given the model is still writing
    When the owner switches AI off, deletes the chat or removes the passage's text
    Then the late reply is not used and a deleted chat does not come back

  # Follow-up
  Scenario: A follow-up question keeps the subject
    Given the owner asked about money bills
    When the owner then asks "Who certifies it?" in the same chat
    Then the search still looks for money bills
    And a question that names its own subject is searched on its own

  # Opening the page
  Scenario: A citation opens the checked PDF page and highlights only the cited words
    Given the local text-native PDF still matches the edition and paragraph used for the answer
    When the owner presses that sentence's citation
    Then the reader rechecks the local source and opens the exact page of that edition
    And the answers are folded away so that the page is in view
    And only a unique, visible text-layer match within the indexed paragraph may be highlighted
    And absent, ambiguous or unmeasurable text receives a clear no-highlight notice on the verified page

  Scenario: An unverifiable citation cannot point to a different document or line
    Given the saved citation has no edition binding, uses OCR, or its source changed
    When the owner attempts to open the cited words
    Then the reader does not guess another PDF, page or line
    And the app explains why exact source opening or highlighting is unavailable
    And a privacy change hides any previous Ask quote and highlight

  Scenario: The panel is locked during recall
    Given a recall gate is locking notes
    Then questions and earlier answers are hidden until it ends

  # History
  Scenario: Chats are kept on this computer and can be deleted
    Given two saved chats
    Then the owner can open either again, delete one, or delete all
    And the privacy panel lists them and can delete them
    And deleting the library text deletes them too, because they quote the books

  Scenario: An old answer is checked again when it is opened
    Given a saved answer whose passage was changed or removed
    When the owner opens that chat
    Then the sentence and passage that no longer match are left out and this is said

  # The agent
  Scenario: The study agent can look up an answer
    When the owner tells the agent "ask my books what is a money bill"
    Then the agent runs the same search and checks, as a read that saves no chat

  # Optional related search (local, no answer generation)
  Scenario: A deliberate offline search finds related books across languages
    Given the owner installed a compatible local word-vector table
    When the owner presses "Find related passages offline" on a Hindi study query
    Then related indexed paragraphs can include an English passage with no keyword match
    And local similarity is not shown as evidence that the answer is correct
    And nothing is sent to an AI, saved as a chat, or added to an online follow-up

  Scenario: An unavailable model cannot break ordinary retrieval
    Given the owner has no usable local word-vector table or the library exceeds its scan budget
    When the owner runs offline related search
    Then lexical matches and exact curated bilingual concepts are still available
    And the app says similarity was not used
    And existing citations still require the same edition and exact source recheck

  Scenario: Limit offline related search to a chosen PDF edition and page range
    Given there are more indexed paragraphs than the full-library similarity budget
    When the owner selects an indexed local PDF edition and a bounded inclusive page range
    Then direct keywords, bilingual aliases and optional word vectors only search those pages
    And a different or moved/deleted edition is refused before any result is shown
    And the response explains the searched page range without guessing a match elsewhere

  Scenario: Prepare a local incremental related-search index for a large library
    Given the owner has installed a local word-vector table
    And the library exceeds the synchronous full-library similarity budget
    When the owner explicitly prepares bounded index batches
    Then only current native PDF indexed paragraphs for the matching model and generation can be ranked
    And incomplete preparation never pretends to cover the whole library
    And each displayed hit still passes the current PDF edition and exact-text check

  Scenario: Source changes and privacy erase invalidate prepared data
    Given there is a prepared vector index
    When an indexed paragraph or document changes or the owner erases the derived index
    Then stale rows cannot be returned or silently revived by a delayed prepare request
    And library deletion cascades and study backups never carry derived vectors
