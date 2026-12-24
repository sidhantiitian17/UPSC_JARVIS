// Do not build, download runtime artifacts, or emit a generic incomplete installer.
console.error(
  'UPSC JARVIS packaging is not verified. Run the source app; see docs/packaged-sidecar.md.'
)
process.exitCode = 1
