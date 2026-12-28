Feature: Topper answer analysis and training (deterministic, no AI)
  The pattern in a topper's answer is counted from the answer text itself.
  Nothing is invented: a metric that cannot be counted from the text given
  is reported as not counted, and no model is asked for an opinion.

  Scenario: Count the pattern of one answer
    Given an answer text, its question and the marks it was written for
    When the analysis engine counts it
    Then it reports word count against the words those marks call for
    And the introduction's length, share and style template
    And the structure: paragraphs, points and headings
    And fact density from figures, dates, laws and named sources found
    And whether a diagram, flowchart, map or table is mentioned
    And the conclusion's length and style
    And whether the directive word (discuss, examine, critically analyse)
      is answered with the wording that directive calls for
    And every number can be recomputed from the text alone

  Scenario: Train on a topper booklet question for a topic
    Given a topic
    When I ask for a training question
    Then I get a question from the topper index that matches the topic,
      with the topper copy and page it came from
    And when the index has no question search or no match, it says so
      plainly instead of inventing a question

  Scenario: Attempt, upload my scan, and compare side by side
    Given a training question
    When I write my answer, or upload a scan of my handwritten answer
    Then the scan is kept on this device with its OCR word boxes,
      offsets and confidences, and survives a restart
    And I see my answer under my name beside the topper's answer
    And the comparison is counted the same way for both answers

  Scenario: Honest practice score, lacks and how it should have been written
    Given my answer and the topper basis for the same question
    When the analysis runs
    Then the practice score shows every component and how it was counted
    And it is labelled a practice score, never predicted UPSC marks
    And each lack names the counted gap against the topper basis
    And the rewrite guidance says exactly what to change, in order:
      introduction, structure, facts, diagram, conclusion, word count
    And when no topper text is available, the basis is the marks and
      directive alone and the report says so

  Scenario: Corpus perspective counted from the collected copies
    Given the collected topper copies are counted in a manifest
      (204 copies, 2013-2025, GS1-GS4, Essay and ten optional subjects)
    When the analysis report is shown
    Then it states that coverage by year, paper and optional subject
    And it names the gaps plainly: no 2010-2012 copies, 2019 thin,
      and no qualifying English/Hindi topper copy
    And it says the copies are coaching test-series booklets, not UPSC
      evaluated copies, and that their handwritten answers are not
      machine-counted, so intro, structure and directive patterns are
      counted only from answer text given to the engine

  Scenario: Review dots on my scanned copy
    Given my uploaded scan with OCR word boxes
    When the review is drawn on the scan
    Then a dot sits at each place the review talks about
    And clicking a dot shows that place's review
    And I can zoom the scan in and out with the reader's zoom steps
    And a review point that cannot be placed on the scan is listed
      without a dot instead of being placed at a guessed spot
