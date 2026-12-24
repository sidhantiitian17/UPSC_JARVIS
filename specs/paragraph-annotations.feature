Feature: Exact local indexed paragraph annotations
  A highlight is an indexed paragraph, not a PDF canvas annotation. Notes stay local.

  Scenario: Explicitly annotate the verified paragraph
    Given a readable indexed PDF and an exact current paragraph preview
    When the owner confirms that digest and an optional bounded note
    Then exactly one annotation is stored for that chunk without model, study or review effects
    And its source span can be proved from the current PDF bytes

  Scenario: Stale or forged source is unavailable
    Given a private annotation or preview for the original edition
    When PDF bytes or indexed span differ
    Then create, read and note update refuse without changing the annotation
    And explicit versioned deletion still works without the PDF

  Scenario: Concurrent or stale notes cannot overwrite newer work
    Given one annotation version
    When two mutations reuse that version or an obsolete identifier
    Then only the first commits and the old request cannot overwrite a recreated annotation

  Scenario: Local storage upgrade and rollback preserve unrelated study data
    Given schema 17 study data
    When schema 18 is installed and then rolled back
    Then unrelated study rows and foreign keys are preserved
    And the annotation table cascades when its source is deleted

  Scenario: Annotation controls are explicit and bound to the visible reader paragraph
    Given the reader is unlocked and the owner explicitly opens the paragraph annotation panel
    When a verified current source is returned
    Then the full quote, optional private note and confirmation control can be used
    And only a deliberate confirmed create, edit or delete sends a mutation
    And changing page, opening a pending gate or expiring the focus timer closes the annotation
    And an unverifiable source offers only version-bound deletion without revealing the note

  Scenario: Delete one saved private annotation without reopening an unavailable PDF
    Given an indexed document with private annotations whose original PDF is absent
    When the owner explicitly opens Manage highlights from the library
    Then a bounded versioned inventory exposes only document and paragraph coordinates and identifiers
    And no quote, private note, path or PDF bytes are returned
    When the owner confirms deletion of one identified version
    Then only that annotation is removed, without deleting any other library source or study records
