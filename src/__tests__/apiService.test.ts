/**
 * What an embedder finds in the console when the API refuses the token.
 */
import { ApiService, isNetworkFailure } from '../services/ApiService';

const TOKEN = 'placeholder-token-1234';

function service(onApiTokenExpired: (() => Promise<string>) | null = null) {
    const onSessionExpired = jest.fn();
    const api = new ApiService(
        {apiToken: TOKEN, apiBaseUrl: 'https://api.example.org', onApiTokenExpired},
        onSessionExpired,
        (key) => key,
    );
    return { api, onSessionExpired };
}

describe('a 401 answer', () => {
    const realFetch = global.fetch;
    let error: jest.SpyInstance;
    let fetchMock: jest.Mock;

    beforeEach(() => {
        error = jest.spyOn(console, 'error').mockImplementation(() => {});
        fetchMock = jest.fn(async () => new Response('{}', {status: 401}));
        global.fetch = fetchMock;
    });
    afterEach(() => {
        error.mockRestore();
        global.fetch = realFetch;
    });

    it('without onApiTokenExpired names the cause in the console, but not the token', async () => {
        const { api } = service();
        await expect(api.fetchConnections({})).rejects.toMatchObject({isSessionExpired: true});
        expect(error).toHaveBeenCalledTimes(1);
        const logged = error.mock.calls[0].map(String).join(' ');
        expect(logged).toContain('401');
        expect(logged).toContain('apiToken');
        expect(logged).toContain('onApiTokenExpired');
        expect(logged).not.toContain(TOKEN);
    });

    it('without onApiTokenExpired ends the session with the same message as before', async () => {
        const { api, onSessionExpired } = service();
        await expect(api.fetchConnections({})).rejects.toMatchObject({isSessionExpired: true, message: 'errors.sessionExpired'});
        expect(onSessionExpired).toHaveBeenCalledTimes(1);
        expect(fetchMock).toHaveBeenCalledTimes(1);
    });

    it('that onApiTokenExpired resolves logs nothing', async () => {
        fetchMock.mockImplementationOnce(async () => new Response('{}', {status: 401}))
            .mockImplementationOnce(async () => new Response('{}', {status: 200}));
        const { api, onSessionExpired } = service(async () => 'fresh-token');
        await expect(api.fetchConnections({})).resolves.toEqual({});
        expect(onSessionExpired).not.toHaveBeenCalled();
        expect(error).not.toHaveBeenCalled();
    });
});

describe('a connection lost while the answer is still being read', () => {
    const realFetch = global.fetch;
    afterEach(() => { global.fetch = realFetch; });

    /** The headers have arrived, the body never does. */
    const cutOff = (status: number, reason: Error) => new Response(new ReadableStream({
        start(controller) { controller.error(reason); },
    }), {status});

    it.each([
        ['Chromium', 'network error'],
        ['Firefox', 'Error in input stream'],
        ['Safari', 'Load failed'],
    ])('is a network failure in the words of %s', async (_browser, words) => {
        for (const status of [200, 500]) {
            global.fetch = jest.fn(async () => cutOff(status, new TypeError(words)));
            const error = await service().api.fetchConnections({}).catch(reason => reason);
            expect(error).toBeInstanceOf(TypeError);
            expect(isNetworkFailure(error)).toBe(true);
        }
    });

    it('is not the same as an answer that is not JSON', async () => {
        global.fetch = jest.fn(async () => new Response('<html>'));
        const error = await service().api.fetchConnections({}).catch(reason => reason);
        expect(error.name).toBe('SyntaxError');
        expect(isNetworkFailure(error)).toBe(false);
    });
});
