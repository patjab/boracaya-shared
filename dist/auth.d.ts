import { type EnvName } from './env';
export { authHeaders, getEmail, getIdToken } from './authToken';
/** The app asking to sign in; it decides the Google client. */
export type AuthApp = 'checkin' | 'admin' | 'operator';
/** The GIS client id per app and environment (cdk#1883, cdk#2779). Each operator entry
 *  holds the shared client until that environment's operator client exists; switching
 *  is one line, and must ship with the same value in the CDK's operatorGoogleClientId. */
export declare const GOOGLE_CLIENT_ID_BY_APP: Record<AuthApp, Record<EnvName, string>>;
export declare function initAuth(app?: AuthApp): Promise<void>;
/** Internal UI adapter used by GoogleSignInButton after initAuth resolves. */
export declare function renderGoogleSignInButton(element: HTMLElement, text?: string): void;
export declare function signOut(): void;
