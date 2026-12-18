/*
 * Copyright 2026, Polytechnique Montreal and contributors
 *
 * This file is licensed under the MIT License.
 * License text available at https://opensource.org/licenses/MIT
 */
global.fetch = jest.fn();
const mockedFetch = global.fetch as jest.MockedFunction<typeof fetch>;

import TestUtils from 'chaire-lib-common/src/test/TestUtils';
import type { RouteParameters } from 'chaire-lib-common/src/services/routing/RoutingService';
import ValhallaMode from '../ValhallaMode';

beforeEach(() => {
    jest.resetAllMocks();
});

describe('ValhallaMode', () => {
    test('validates its mode and port configuration', () => {
        expect(() => new ValhallaMode('walking', '', 8002, 'pedestrian')).not.toThrow();
        expect(() => new ValhallaMode('walking', '', 0, 'pedestrian')).toThrow(
            'ValhallaMode: port number must be valid'
        );
    });

    test('uses the configured costing for a route request', async () => {
        mockedFetch.mockResolvedValue({
            ok: true,
            json: jest.fn().mockResolvedValue({})
        } as unknown as Response);

        const mode = new ValhallaMode('walking', '', 8002, 'auto_pedestrian');
        const params: RouteParameters = {
            mode: 'walking',
            points: {
                type: 'FeatureCollection',
                features: [TestUtils.makePoint([-73, 45]), TestUtils.makePoint([-73.1, 45.1])]
            }
        };
        await mode.route(params);

        const fetchCall = mockedFetch.mock.calls[0];
        if (!fetchCall?.[1]) {
            throw new Error('Expected Valhalla route request options');
        }

        expect(fetchCall[0]).toBe('http://localhost:8002/route');
        expect(JSON.parse(fetchCall[1].body as string).costing).toBe('auto_pedestrian');
    });

    test('rejects a request for a different mode', async () => {
        const mode = new ValhallaMode('walking', '', 8002, 'pedestrian');
        const params: RouteParameters = {
            mode: 'cycling',
            points: {
                type: 'FeatureCollection',
                features: [TestUtils.makePoint([-73, 45]), TestUtils.makePoint([-73.1, 45.1])]
            }
        };

        await expect(mode.route(params)).rejects.toThrow('ValhallaMode: Calling function with wrong mode');
        expect(mockedFetch).not.toHaveBeenCalled();
    });
});
