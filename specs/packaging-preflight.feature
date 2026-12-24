Feature: Read-only packaged resource preflight
  Scenario: Inspect a staged local distribution
    Given the owner explicitly supplies an already-built staging root and expected target
    When preflight validates its executable header, build metadata, configs, migration and notice inventory
    Then it may write a deterministic SHA-256 manifest outside the staging root
    And does not execute anything from the distribution
    And does not claim the binary starts or the installer works

  Scenario: Reject missing or unsafe resources
    Given the staging tree has a wrong architecture, invalid config, missing migration or unsafe path
    Then preflight refuses and never creates a manifest
    And an existing manifest can never be overwritten


  Scenario: Pinned Windows x64 release payload verification
    Given an independent reviewed external manifest SHA and expected declared source commit
    Then exact stage and optional separate copied payload paths, byte counts and digests must match
    And checkout config bytes and the declared notice inventory must match exactly
    And path aliases, extra empty directories, linked resources, wrong architecture and malformed manifests refuse
    And neither verification nor a matching header is proof of startup, signing or installation

  Scenario: Incomplete packaging stays unavailable
    Given no real standalone sidecar or clean Windows installer verified
    Then source build remains available
    And generic artifact scripts and beforePack refuse to emit an incomplete package
    And extra-resource destinations are explicitly limited to the sidecar, config, notices, and build metadata
    And the uninstall template never deletes study data or unrelated login registrations
