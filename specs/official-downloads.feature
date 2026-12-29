Feature: Owner-requested official PDFs
  Scenario: Download one public file in Study
    When I submit a direct HTTPS PDF address for NCERT, Economic Survey, Budget, ARC or PIB
    Then the app saves the file with its exact URL, source, UTC retrieval date and SHA-256
    And I can add it to the library explicitly
  Scenario: Verify NCERT against the system trust store
    When I download an approved NCERT textbook
    Then the OS verifies its certificate chain and hostname
    And a verification failure leaves no file and triggers no retry
  Scenario: Fail closed
    Then unknown hosts or paths never reach the network
    And redirects, oversized files and non-PDF responses leave no download
