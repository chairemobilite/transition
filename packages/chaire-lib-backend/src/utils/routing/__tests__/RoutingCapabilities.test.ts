/*
 * Copyright 2026, Polytechnique Montreal and contributors
 *
 * This file is licensed under the MIT License.
 * License text available at https://opensource.org/licenses/MIT
 */
import osrmProcessManager from '../../processManagers/OSRMProcessManager';
import valhallaService from '../../valhalla/ValhallaService';
import { getAvailableRoutingCapabilities } from '../RoutingCapabilities';

jest.mock('../../processManagers/OSRMProcessManager', () => ({
    __esModule: true,
    default: { availableRoutingModes: jest.fn() }
}));

jest.mock('../../valhalla/ValhallaService', () => ({
    __esModule: true,
    default: {
        getAvailableRoutingModes: jest.fn(),
        getSupportedCalculations: jest.fn(() => ['route', 'tableFrom', 'tableTo', 'isochrone']),
        isAvailable: jest.fn()
    }
}));

const availableOsrmModesMock = jest.mocked(osrmProcessManager.availableRoutingModes);
const configuredValhallaModesMock = jest.mocked(valhallaService.getAvailableRoutingModes);
const valhallaAvailableMock = jest.mocked(valhallaService.isAvailable);

describe('getAvailableRoutingCapabilities', () => {
    beforeEach(() => {
        availableOsrmModesMock.mockReset();
        availableOsrmModesMock.mockResolvedValue([]);
        configuredValhallaModesMock.mockReset();
        configuredValhallaModesMock.mockReturnValue(['walking', 'cycling', 'driving']);
        valhallaAvailableMock.mockReset();
        valhallaAvailableMock.mockResolvedValue(true);
    });

    test('does not probe Valhalla when no modes are configured and enabled', async () => {
        configuredValhallaModesMock.mockReturnValue([]);

        expect(await getAvailableRoutingCapabilities()).toEqual([]);
        expect(valhallaAvailableMock).not.toHaveBeenCalled();
    });

    test('does not advertise Valhalla when all configured modes are unavailable', async () => {
        valhallaAvailableMock.mockResolvedValue(false);

        expect(await getAvailableRoutingCapabilities()).toEqual([]);
        expect(valhallaAvailableMock).toHaveBeenCalledTimes(3);
    });

    test('advertises only the configured Valhalla modes that are available', async () => {
        availableOsrmModesMock.mockResolvedValue(['walking']);
        valhallaAvailableMock.mockImplementation(async (mode) => mode !== 'cycling');

        const capabilities = await getAvailableRoutingCapabilities();

        expect(capabilities).toEqual([
            {
                engine: 'osrm',
                modes: ['walking'],
                methods: ['route', 'mapMatch', 'tableFrom', 'tableTo']
            },
            {
                engine: 'valhalla',
                modes: ['walking', 'driving'],
                methods: ['route', 'tableFrom', 'tableTo', 'isochrone']
            }
        ]);
        expect(valhallaAvailableMock.mock.calls.map(([mode]) => mode)).toEqual([
            'walking',
            'cycling',
            'driving'
        ]);
    });

    test('isolates Valhalla probes that throw or reject while preserving other capabilities', async () => {
        const syncError = new Error('invalid Valhalla mode');
        const asyncError = new Error('Valhalla probe failed');
        valhallaAvailableMock.mockImplementation((mode) => {
            if (mode === 'walking') {
                throw syncError;
            }
            if (mode === 'cycling') {
                return Promise.reject(asyncError);
            }
            return Promise.resolve(true);
        });
        availableOsrmModesMock.mockResolvedValue(['walking']);
        const warningMock = jest.spyOn(console, 'warn').mockImplementation();

        try {
            expect(await getAvailableRoutingCapabilities()).toEqual([
                {
                    engine: 'osrm',
                    modes: ['walking'],
                    methods: ['route', 'mapMatch', 'tableFrom', 'tableTo']
                },
                {
                    engine: 'valhalla',
                    modes: ['driving'],
                    methods: ['route', 'tableFrom', 'tableTo', 'isochrone']
                }
            ]);
            expect(warningMock).toHaveBeenCalledWith(
                'Valhalla availability probe failed for mode "walking"; treating it as unavailable',
                syncError
            );
            expect(warningMock).toHaveBeenCalledWith(
                'Valhalla availability probe failed for mode "cycling"; treating it as unavailable',
                asyncError
            );
        } finally {
            warningMock.mockRestore();
        }
    });

    test('preserves Valhalla capabilities when OSRM discovery rejects', async () => {
        const osrmError = new Error('OSRM discovery failed');
        availableOsrmModesMock.mockRejectedValue(osrmError);
        valhallaAvailableMock.mockImplementation(async (mode) => mode === 'walking');
        const warningMock = jest.spyOn(console, 'warn').mockImplementation();

        try {
            expect(await getAvailableRoutingCapabilities()).toEqual([
                {
                    engine: 'valhalla',
                    modes: ['walking'],
                    methods: ['route', 'tableFrom', 'tableTo', 'isochrone']
                }
            ]);
            expect(warningMock).toHaveBeenCalledWith(
                'OSRM availability discovery failed; treating OSRM as unavailable',
                osrmError
            );
        } finally {
            warningMock.mockRestore();
        }
    });
});
