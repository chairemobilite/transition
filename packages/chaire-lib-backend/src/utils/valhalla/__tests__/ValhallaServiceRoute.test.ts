/*
 * Copyright 2026, Polytechnique Montreal and contributors
 *
 * This file is licensed under the MIT License.
 * License text available at https://opensource.org/licenses/MIT
 */

global.fetch = jest.fn();
const mockedFetch = global.fetch as jest.MockedFunction<typeof fetch>;

import valhallaService from '../ValhallaService';
import TestUtils from 'chaire-lib-common/src/test/TestUtils';
import type { RouteParameters } from 'chaire-lib-common/src/services/routing/RoutingService';
import * as Status from 'chaire-lib-common/src/utils/Status';
import serverConfig from '../../../config/server.config';

const valhallaModes = ['driving', 'cycling', 'walking'] as const;
const originalEnablements = valhallaModes.map((mode) => ({
    mode,
    enabled: serverConfig.routing[mode]!.engines.valhalla!.enabled
}));
const originalCostings = valhallaModes.map((mode) => ({
    mode,
    costing: serverConfig.routing[mode]!.engines.valhalla!.costing
}));

beforeEach(() => {
    jest.resetAllMocks();
    originalEnablements.forEach(({ mode }) => {
        serverConfig.routing[mode]!.engines.valhalla!.enabled = true;
    });
    originalCostings.forEach(({ mode, costing }) => {
        serverConfig.routing[mode]!.engines.valhalla!.costing = costing;
    });
});

afterAll(() => {
    originalEnablements.forEach(({ mode, enabled }) => {
        serverConfig.routing[mode]!.engines.valhalla!.enabled = enabled;
    });
    originalCostings.forEach(({ mode, costing }) => {
        serverConfig.routing[mode]!.engines.valhalla!.costing = costing;
    });
});

test('uses the mode-specific Valhalla host and port configuration', () => {
    const valhallaConfig = serverConfig.routing.walking?.engines.valhalla;
    if (!valhallaConfig) {
        throw new Error('Expected Valhalla config defaults');
    }

    expect(valhallaService.getMode('walking').getHostPort()).toEqual({
        host: valhallaConfig.host ?? 'localhost',
        port: valhallaConfig.port
    });
});

test.each([
    [true, 'break_through'],
    [false, 'break']
] as const)('maps continueStraight=%s to Valhalla waypoint types', async (continueStraight, expectedType) => {
    mockedFetch.mockResolvedValue({
        ok: true,
        json: jest.fn().mockResolvedValue({})
    } as unknown as Response);

    const points = [
        TestUtils.makePoint([-73, 45]),
        TestUtils.makePoint([-73.1, 45.1]),
        TestUtils.makePoint([-73.2, 45.2])
    ];
    const params: RouteParameters = {
        mode: 'walking',
        points: { type: 'FeatureCollection', features: points },
        continueStraight
    };

    await valhallaService.route(params);

    const fetchCall = mockedFetch.mock.calls[0];
    if (!fetchCall) {
        throw new Error('Expected Valhalla to make a route request');
    }

    const request = fetchCall[1];
    if (!request) {
        throw new Error('Expected Valhalla route request options');
    }

    const body = JSON.parse(request.body as string);
    expect(body.locations).toEqual([
        { lon: -73, lat: 45 },
        { lon: -73.1, lat: 45.1, type: expectedType },
        { lon: -73.2, lat: 45.2 }
    ]);
});

test('uses the costing configured for the requested mode', async () => {
    serverConfig.routing.walking!.engines.valhalla!.costing = 'auto_pedestrian';
    mockedFetch.mockResolvedValue({
        ok: true,
        json: jest.fn().mockResolvedValue({})
    } as unknown as Response);

    await valhallaService.route({
        mode: 'walking',
        points: {
            type: 'FeatureCollection',
            features: [TestUtils.makePoint([-73, 45]), TestUtils.makePoint([-73.1, 45.1])]
        }
    });

    const fetchCall = mockedFetch.mock.calls[0];
    if (!fetchCall?.[1]) {
        throw new Error('Expected Valhalla route request options');
    }

    expect(JSON.parse(fetchCall[1].body as string).costing).toBe('auto_pedestrian');
});

test('tableFrom converts Valhalla matrix rows to meter and second arrays', async () => {
    mockedFetch.mockResolvedValue({
        ok: true,
        json: jest.fn().mockResolvedValue({
            sources_to_targets: {
                durations: [[10, 20, null]],
                distances: [[0.5, 1.25, null]]
            }
        })
    } as unknown as Response);

    const origin = TestUtils.makePoint([-73, 45]);
    const destinations = [
        TestUtils.makePoint([-73.1, 45.1]),
        TestUtils.makePoint([-73.2, 45.2]),
        TestUtils.makePoint([-73.3, 45.3])
    ];
    const result = await valhallaService.tableFrom({
        mode: 'walking',
        origin,
        destinations
    });

    expect(Status.unwrap(result)).toEqual({
        query: 'http://localhost:8002/sources_to_targets',
        durations: [10, 20, null],
        distances: [500, 1250, null]
    });

    const fetchCall = mockedFetch.mock.calls[0];
    if (!fetchCall?.[1]) {
        throw new Error('Expected Valhalla table request options');
    }

    expect(JSON.parse(fetchCall[1].body as string)).toEqual({
        sources: [{ lon: -73, lat: 45 }],
        targets: [
            { lon: -73.1, lat: 45.1 },
            { lon: -73.2, lat: 45.2 },
            { lon: -73.3, lat: 45.3 }
        ],
        costing: 'pedestrian',
        units: 'kilometers',
        verbose: false
    });
});

test('tableTo converts Valhalla matrix columns to meter and second arrays', async () => {
    mockedFetch.mockResolvedValue({
        ok: true,
        json: jest.fn().mockResolvedValue({
            sources_to_targets: {
                durations: [[10], [null]],
                distances: [[0.5], [null]]
            }
        })
    } as unknown as Response);

    const origins = [
        TestUtils.makePoint([-73.1, 45.1]),
        TestUtils.makePoint([-73.2, 45.2])
    ];
    const destination = TestUtils.makePoint([-73, 45]);
    const result = await valhallaService.tableTo({
        mode: 'cycling',
        origins,
        destination
    });

    expect(Status.unwrap(result)).toEqual({
        query: 'http://localhost:8002/sources_to_targets',
        durations: [10, null],
        distances: [500, null]
    });

    const fetchCall = mockedFetch.mock.calls[0];
    if (!fetchCall?.[1]) {
        throw new Error('Expected Valhalla table request options');
    }

    expect(JSON.parse(fetchCall[1].body as string)).toEqual({
        sources: [
            { lon: -73.1, lat: 45.1 },
            { lon: -73.2, lat: 45.2 }
        ],
        targets: [{ lon: -73, lat: 45 }],
        costing: 'bicycle',
        units: 'kilometers',
        verbose: false
    });
});
