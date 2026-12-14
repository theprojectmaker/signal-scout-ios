// The iCloud signing key the app uses for the web route (api.apple-cloudkit.com).
// EMPTY in this public repository on purpose. The TestFlight build pipeline writes the real value into this file just
// before it builds (from the private RC_SEED repository secret). Over-the-air updates are built from the repository as
// it is, so they never contain it: an installed app keeps the copy it stored on first launch.
export const RC_SEED = '';
