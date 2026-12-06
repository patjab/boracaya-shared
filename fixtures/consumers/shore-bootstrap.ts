import {
  GuestEventApi,
  PublicApi,
  SHELL_KEYS,
  SiteUrls,
  getJson,
  isShellKey,
  type PublicEventMetadata,
} from 'boracaya-shared/bootstrap';

/** Only `true` pauses open sign-ups (14.3); absent, false and null mean open. */
const signupsOpen = (config: Pick<PublicEventMetadata, 'openSignupsPaused'>): boolean =>
  config.openSignupsPaused !== true;

export const shoreBootstrap = {
  config: `${PublicApi.EVENTS}/fixture-event/config`,
  feed: GuestEventApi.momentsPublic('fixture-event'),
  publicSite: SiteUrls.PUBLIC,
  firstShell: SHELL_KEYS[0],
  validShell: isShellKey(SHELL_KEYS[0]),
  read: getJson,
  signupsOpen,
};
