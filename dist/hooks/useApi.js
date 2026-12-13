"use strict";
Object.defineProperty(exports, "__esModule", { value: true });
exports.useApi = void 0;
const react_1 = require("react");
const apiHosts_1 = require("../apiHosts");
const auth_1 = require("../auth");
const discardBody_1 = require("../discardBody");
const useApi = (url, defaultOptions) => {
    const [state, setState] = (0, react_1.useState)({ data: null, isLoading: false, error: null });
    const execute = (0, react_1.useCallback)(async (overrideOptions) => {
        setState(s => ({ ...s, isLoading: true, error: null }));
        try {
            // Attach the Google ID token (when signed in) so gated endpoints accept
            // the call — only to a first-party API host that takes it (shared#199;
            // never public-api, cdk#2919); callers can still override any header. #161.
            const response = await fetch(url, {
                ...defaultOptions,
                ...overrideOptions,
                headers: {
                    ...((0, apiHosts_1.isOrganizerApiUrl)(url) ? (0, auth_1.authHeaders)() : {}),
                    ...defaultOptions === null || defaultOptions === void 0 ? void 0 : defaultOptions.headers,
                    ...overrideOptions === null || overrideOptions === void 0 ? void 0 : overrideOptions.headers,
                },
            });
            if (!response.ok) {
                await (0, discardBody_1.discardBody)(response);
                throw new Error(`HTTP ${response.status}`);
            }
            const data = await response.json();
            setState({ data, isLoading: false, error: null });
            return data;
        }
        catch (err) {
            const error = err instanceof Error ? err.message : String(err);
            setState(s => ({ ...s, isLoading: false, error }));
            throw err;
        }
    }, [url]);
    return { ...state, execute };
};
exports.useApi = useApi;
