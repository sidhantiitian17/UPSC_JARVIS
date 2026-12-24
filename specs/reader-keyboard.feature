Feature: Intentional local PDF page keyboard navigation
  Scenario: Page shortcuts require the focused PDF viewport
    Given an open PDF with a saved reading position
    When the owner uses arrows or page keys outside its viewport, in editable controls, or with modifiers
    Then the reading position is unchanged and no position write is emitted
    And an explicit local unmodified page key still navigates and saves the position
  Scenario: A background reader cannot respond while inert
    Given the reader is covered by an active modal
    When a background key event arrives
    Then the reading position remains unchanged
