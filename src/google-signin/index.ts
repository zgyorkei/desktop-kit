// desktop-kit/google-signin: the desktop Google sign-in (PKCE on a loopback port) and the kept Google session. Main
// process only: the client secret and the tokens never leave it.
export {
  BASE_SCOPES,
  DRIVE_APPDATA_SCOPE,
  DRIVE_FILE_SCOPE,
  GOOGLE_AUTH_URI,
  GOOGLE_REVOKE_URI,
  GOOGLE_TOKEN_URI,
  SIGN_IN_TIMEOUT_MS,
  SessionRevokedError,
  SignInCancelledError,
  claimsOf,
  googleSignIn,
  loadOAuthClient,
  parseOAuthClient,
  refreshGoogleTokens,
  type Fetch,
  type GoogleTokens,
  type OAuthClient,
  type SignInOptions,
} from './oauth';
export { GoogleSession, type GoogleAccount, type GoogleSessionOptions, type SecretBox, type SessionEnded } from './session';
