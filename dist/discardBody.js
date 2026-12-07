"use strict";
Object.defineProperty(exports, "__esModule", { value: true });
exports.discardBody = discardBody;
/**
 * Read a response's body to the end and drop it. A call path that answers
 * from a response's status alone reads the body first, here or inline where it
 * already holds a promise chain (report.ts), so the request completes in the
 * browser: Chromium keeps a fetch whose response
 * carries `Cache-Control: no-store` open for the life of the document until
 * its body is read (a page-load idle wait then never ends). Reading, not
 * `body.cancel()`, which the browser reports as a failed request.
 *
 * Never throws: a body that is already used, cannot be read, or an adapter's
 * response without `text()` leaves the caller's result as it was.
 */
async function discardBody(res) {
    try {
        await res.text();
    }
    catch (_a) {
        // Nothing left to read: the caller's answer does not depend on the body.
    }
}
