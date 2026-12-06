"use strict";
Object.defineProperty(exports, "__esModule", { value: true });
exports.unlinkIdentity = exports.claimIdentity = exports.refreshGuestSession = exports.loginNoEvent = exports.guestTokenExpiresInSeconds = exports.guestSubjectFromToken = exports.guestLinkedEmail = exports.guestAuthHeaders = exports.exchangeLegacyInvite = exports.exchangeInvitationToken = exports.hasGuestSession = exports.ensureGuestToken = exports.clearGuestToken = exports.isPlatformApiUrl = exports.isOrganizerApiUrl = exports.idTokenExpiresInSeconds = exports.signOut = exports.initAuth = exports.getIdToken = exports.getEmail = exports.authHeaders = void 0;
/** Browser identity and guest-token operations. UI controls live in `boracaya-shared/ui`. */
var auth_1 = require("../auth");
Object.defineProperty(exports, "authHeaders", { enumerable: true, get: function () { return auth_1.authHeaders; } });
Object.defineProperty(exports, "getEmail", { enumerable: true, get: function () { return auth_1.getEmail; } });
Object.defineProperty(exports, "getIdToken", { enumerable: true, get: function () { return auth_1.getIdToken; } });
Object.defineProperty(exports, "initAuth", { enumerable: true, get: function () { return auth_1.initAuth; } });
Object.defineProperty(exports, "signOut", { enumerable: true, get: function () { return auth_1.signOut; } });
var authToken_1 = require("../authToken");
Object.defineProperty(exports, "idTokenExpiresInSeconds", { enumerable: true, get: function () { return authToken_1.idTokenExpiresInSeconds; } });
var apiHosts_1 = require("../apiHosts");
Object.defineProperty(exports, "isOrganizerApiUrl", { enumerable: true, get: function () { return apiHosts_1.isOrganizerApiUrl; } });
Object.defineProperty(exports, "isPlatformApiUrl", { enumerable: true, get: function () { return apiHosts_1.isPlatformApiUrl; } });
var guestAuth_1 = require("../guestAuth");
Object.defineProperty(exports, "clearGuestToken", { enumerable: true, get: function () { return guestAuth_1.clearGuestToken; } });
Object.defineProperty(exports, "ensureGuestToken", { enumerable: true, get: function () { return guestAuth_1.ensureGuestToken; } });
Object.defineProperty(exports, "hasGuestSession", { enumerable: true, get: function () { return guestAuth_1.hasGuestSession; } });
Object.defineProperty(exports, "exchangeInvitationToken", { enumerable: true, get: function () { return guestAuth_1.exchangeInvitationToken; } });
Object.defineProperty(exports, "exchangeLegacyInvite", { enumerable: true, get: function () { return guestAuth_1.exchangeLegacyInvite; } });
Object.defineProperty(exports, "guestAuthHeaders", { enumerable: true, get: function () { return guestAuth_1.guestAuthHeaders; } });
Object.defineProperty(exports, "guestLinkedEmail", { enumerable: true, get: function () { return guestAuth_1.guestLinkedEmail; } });
Object.defineProperty(exports, "guestSubjectFromToken", { enumerable: true, get: function () { return guestAuth_1.guestSubjectFromToken; } });
Object.defineProperty(exports, "guestTokenExpiresInSeconds", { enumerable: true, get: function () { return guestAuth_1.guestTokenExpiresInSeconds; } });
Object.defineProperty(exports, "loginNoEvent", { enumerable: true, get: function () { return guestAuth_1.loginNoEvent; } });
Object.defineProperty(exports, "refreshGuestSession", { enumerable: true, get: function () { return guestAuth_1.refreshGuestSession; } });
// The Google link (shared#219): its own module, so a page that never links or unlinks an
// account does not ship it.
var identityLink_1 = require("../identityLink");
Object.defineProperty(exports, "claimIdentity", { enumerable: true, get: function () { return identityLink_1.claimIdentity; } });
Object.defineProperty(exports, "unlinkIdentity", { enumerable: true, get: function () { return identityLink_1.unlinkIdentity; } });
