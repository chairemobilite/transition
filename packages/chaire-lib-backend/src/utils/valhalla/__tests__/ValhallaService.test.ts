/*
 * Copyright 2026, Polytechnique Montreal and contributors
 *
 * This file is licensed under the MIT License.
 * License text available at https://opensource.org/licenses/MIT
 */
import serverConfig from '../../../config/server.config';
import valhallaService from '../ValhallaService';

const configuredModes = ['driving', 'cycling', 'walking'] as const;
const originalEnablements = configuredModes.map((mode) => ({
    mode,
    enabled: serverConfig.routing[mode]!.engines.valhalla!.enabled
}));

const setValhallaModeEnabled = (mode: (typeof configuredModes)[number], enabled: boolean) => {
    serverConfig.routing[mode]!.engines.valhalla!.enabled = enabled;
};

describe('ValhallaService', () => {
    beforeEach(() => {
        configuredModes.forEach((mode) => setValhallaModeEnabled(mode, false));
    });

    afterAll(() => {
        originalEnablements.forEach(({ mode, enabled }) => setValhallaModeEnabled(mode, enabled));
    });

    test('reports only modes enabled in the per-mode configuration', () => {
        setValhallaModeEnabled('cycling', true);
        setValhallaModeEnabled('walking', true);

        expect(valhallaService.getAvailableRoutingModes()).toEqual(['cycling', 'walking']);
    });

    test('creates a mode using its configured endpoint and costing', () => {
        setValhallaModeEnabled('walking', true);

        expect(valhallaService.getMode('walking').getHostPort()).toEqual({
            host: 'localhost',
            port: 8002
        });
    });

    test('refuses to create a mode when its Valhalla engine is disabled', () => {
        expect(() => valhallaService.getMode('walking')).toThrow(
            'Valhalla engine is not enabled for routing mode walking'
        );
    });
});
