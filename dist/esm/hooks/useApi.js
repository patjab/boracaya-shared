import { useState, useCallback } from 'react';
import { isOrganizerApiUrl } from '../apiHosts.js';
import { authHeaders } from '../auth.js';
import { discardBody } from '../discardBody.js';
export const useApi = (url, defaultOptions) => {
    const [state, setState] = useState({ data: null, isLoading: false, error: null });
    const execute = useCallback(async (overrideOptions) => {
        setState(s => ({ ...s, isLoading: true, error: null }));
        try {
            // Attach the Google ID token (when signed in) so gated endpoints accept
            // the call — only to a first-party API host that takes it (shared#199;
            // never public-api, cdk#2919); callers can still override any header. #161.
            const response = await fetch(url, {
                ...defaultOptions,
                ...overrideOptions,
                headers: {
                    ...(isOrganizerApiUrl(url) ? authHeaders() : {}),
                    ...defaultOptions === null || defaultOptions === void 0 ? void 0 : defaultOptions.headers,
                    ...overrideOptions === null || overrideOptions === void 0 ? void 0 : overrideOptions.headers,
                },
            });
            if (!response.ok) {
                await discardBody(response);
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
