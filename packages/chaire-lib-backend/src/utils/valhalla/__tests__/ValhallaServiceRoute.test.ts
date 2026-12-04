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

beforeEach(() => {
    jest.resetAllMocks();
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
