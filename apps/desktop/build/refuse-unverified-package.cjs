// Source-only hold: no installer has passed clean-target execution/signing.
module.exports = async function refuseUnverifiedPackage() {
  throw new Error(
    'UPSC JARVIS packaging is not verified. Use the source-run app and the static sidecar preflight.'
  )
}
