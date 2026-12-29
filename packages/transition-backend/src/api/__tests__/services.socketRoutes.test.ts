/*
 * Copyright 2022, Polytechnique Montreal and contributors
 *
 * This file is licensed under the MIT License.
 * License text available at https://opensource.org/licenses/MIT
 */
import { EventEmitter } from 'events';

import routes from '../services.socketRoutes';
import TrError from 'chaire-lib-common/lib/utils/TrError';
import * as Status from 'chaire-lib-common/lib/utils/Status';
import osrmService from 'chaire-lib-backend/lib/utils/osrm/OSRMService';
import valhallaService from 'chaire-lib-backend/lib/utils/valhalla/ValhallaService';
import TestUtils from 'chaire-lib-common/lib/test/TestUtils';
import trRoutingProcessManager from 'chaire-lib-backend/lib/utils/processManagers/TrRoutingProcessManager';
import { TrRoutingConstants } from 'chaire-lib-common/lib/api/TrRouting';
import trRoutingService from 'chaire-lib-backend/lib/utils/trRouting/TrRoutingServiceBackend';
import { ExecutableJob } from '../../services/executableJob/ExecutableJob';
import jobsDbQueries from '../../models/db/jobs.db.queries';
import Users from 'chaire-lib-backend/lib/services/users/users';
import { TransitAccessibilityMapCalculator } from '../../services/accessibilityMap/TransitAccessibilityMapCalculator';
import { TripRoutingQueryAttributes } from 'chaire-lib-common/src/services/routing/types';
import { CsvFileAndMapping } from 'transition-common/lib/services/csv';
import type * as RoutingService from 'chaire-lib-common/lib/services/routing/RoutingService';

const socketStub = new EventEmitter();
routes(socketStub, 1);

// Mocks for osrm service
jest.mock('chaire-lib-backend/lib/utils/osrm/OSRMService', () => {
    return {
        route: jest.fn(),
        tableFrom: jest.fn(),
        tableTo: jest.fn(),
        match: jest.fn(),
        getSupportedCalculations: jest.fn().mockReturnValue(['route', 'mapMatch', 'tableFrom', 'tableTo'])
    }
});
const mockedRoute = osrmService.route as jest.MockedFunction<typeof osrmService.route>;
const mockedTableFrom = osrmService.tableFrom as jest.MockedFunction<typeof osrmService.tableFrom>;
const mockedTableTo = osrmService.tableTo as jest.MockedFunction<typeof osrmService.tableTo>;
const mockedMatch = osrmService.match as jest.MockedFunction<typeof osrmService.match>;
const mockedOsrmSupportedCalculations = osrmService.getSupportedCalculations as jest.MockedFunction<
    typeof osrmService.getSupportedCalculations
>;

jest.mock('chaire-lib-backend/lib/utils/processManagers/OSRMProcessManager', () => ({
    availableRoutingModes: jest.fn().mockResolvedValue(['walking'])
}));

jest.mock('chaire-lib-backend/lib/utils/valhalla/ValhallaService', () => ({
    route: jest.fn(),
    tableFrom: jest.fn(),
    tableTo: jest.fn(),
    isochrone: jest.fn(),
    isAvailable: jest.fn().mockResolvedValue(true),
    getAvailableRoutingModes: jest.fn().mockReturnValue(['walking', 'cycling', 'driving']),
    getSupportedCalculations: jest.fn().mockReturnValue(['route', 'tableFrom', 'tableTo', 'isochrone'])
}));
const mockedValhallaRoute = valhallaService.route as jest.MockedFunction<typeof valhallaService.route>;
const mockedValhallaTableFrom = valhallaService.tableFrom as jest.MockedFunction<typeof valhallaService.tableFrom>;
const mockedValhallaTableTo = valhallaService.tableTo as jest.MockedFunction<typeof valhallaService.tableTo>;
const mockedValhallaIsochrone = valhallaService.isochrone as jest.MockedFunction<typeof valhallaService.isochrone>;
const mockedValhallaAvailable = valhallaService.isAvailable as jest.MockedFunction<typeof valhallaService.isAvailable>;
const mockedValhallaModes = valhallaService.getAvailableRoutingModes as jest.MockedFunction<
    typeof valhallaService.getAvailableRoutingModes
>;
const mockedValhallaSupportedCalculations = valhallaService.getSupportedCalculations as jest.MockedFunction<
    typeof valhallaService.getSupportedCalculations
>;

// mocks for trRouting process manager
jest.mock('chaire-lib-backend/lib/utils/processManagers/TrRoutingProcessManager', () => {
    return {
        stop: jest.fn(),
        restart: jest.fn(),
        status: jest.fn()
    }
});
const mockedStop = trRoutingProcessManager.stop as jest.MockedFunction<typeof trRoutingProcessManager.stop>;
const mockedRestart = trRoutingProcessManager.restart as jest.MockedFunction<typeof trRoutingProcessManager.restart>;
const mockedStatus = trRoutingProcessManager.status as jest.MockedFunction<typeof trRoutingProcessManager.status>;

jest.mock('../../models/db/jobs.db.queries', () => {
    return {
        create: jest.fn().mockResolvedValue(1)
    }
});
const mockedJobCreate = jobsDbQueries.create as jest.MockedFunction<typeof jobsDbQueries.create>;

jest.mock('../../services/accessibilityMap/TransitAccessibilityMapCalculator', () => ({
    TransitAccessibilityMapCalculator: {
        calculateWithPolygons: jest.fn()
    }
}))
const mockedCalculateMapWithPolygon = TransitAccessibilityMapCalculator.calculateWithPolygons as jest.MockedFunction<typeof TransitAccessibilityMapCalculator.calculateWithPolygons>;

const mockedEnqueue = ExecutableJob.prototype.enqueue = jest.fn().mockResolvedValue(true);
const mockedRefresh = ExecutableJob.prototype.refresh = jest.fn().mockResolvedValue(true);

beforeEach(() => {
    jest.clearAllMocks();
    mockedValhallaModes.mockReturnValue(['walking', 'cycling', 'driving']);
    mockedValhallaAvailable.mockResolvedValue(true);
});

describe('routing engine services routes', () => {
    const points = [TestUtils.makePoint([-73, 45]), TestUtils.makePoint([-73.1, 45.1])];
    const routeParameters = {
        mode: 'walking',
        engine: 'osrm',
        points: { type: 'FeatureCollection' as const, features: points },
        withAlternatives: true
    };
    const matchParameters: RoutingService.MapMatchParameters = {
        mode: 'walking',
        points: { type: 'FeatureCollection', features: points }
    };

    test('Route correctly', (done) => {
        mockedRoute.mockResolvedValueOnce(Status.createOk({ routes: [], waypoints: [] }));
        socketStub.emit('service.routing.route', routeParameters, (status) => {
            expect(mockedRoute).toHaveBeenCalledWith(routeParameters);
            expect(Status.isStatusOk(status)).toBe(true);
            expect(Status.unwrap(status)).toEqual({
                routes: [], waypoints: []
            });
            done();
        });
    });

    test('Route with error', (done) => {
        const message = 'Error while routing';
        const code = 'CODE';
        const localizedMessage = 'transit:Message';
        const error = new TrError(message, code, localizedMessage);
        mockedRoute.mockRejectedValueOnce(error);
        socketStub.emit('service.routing.route', routeParameters, function (status) {
            expect(mockedRoute).toHaveBeenCalledWith(routeParameters);
            expect(!Status.isStatusOk(status)).toBe(true);
            expect(Status.isStatusError(status)).toBe(true);
            expect((status as any).error).toEqual(message);
            done();
        });
    });

    test('Match correctly', (done) => {
        mockedMatch.mockResolvedValueOnce(Status.createOk({ tracepoints: [], matchings: [] }));
        socketStub.emit('service.osrmRouting.match', matchParameters, (status) => {
            console.log('status of the match', status);
            expect(mockedMatch).toHaveBeenCalledWith(matchParameters);
            expect(Status.isStatusOk(status)).toBe(true);
            expect(Status.unwrap(status)).toEqual({
                tracepoints: [], matchings: []
            });
            done();
        });
    });

    test('Match with error', (done) => {
        const message = 'Error while matching';
        const code = 'CODE';
        const localizedMessage = 'transit:Message';
        const error = new TrError(message, code, localizedMessage);
        mockedMatch.mockRejectedValueOnce(error);
        socketStub.emit('service.osrmRouting.match', matchParameters, function (status) {
            expect(mockedMatch).toHaveBeenCalledWith(matchParameters);
            expect(!Status.isStatusOk(status)).toBe(true);
            expect(Status.isStatusError(status)).toBe(true);
            expect((status as any).error).toEqual(message);
            done();
        });
    });

    test('Route dispatches to Valhalla when requested', (done) => {
        const parameters = { ...routeParameters, engine: 'valhalla' };
        mockedValhallaRoute.mockResolvedValueOnce(Status.createOk({ routes: [], waypoints: [] }));
        socketStub.emit('service.routing.route', parameters, (status) => {
            expect(mockedValhallaRoute).toHaveBeenCalledWith(parameters);
            expect(mockedRoute).not.toHaveBeenCalled();
            expect(Status.isStatusOk(status)).toBe(true);
            done();
        });
    });

    test('availableRoutingModesAndCapabilities returns modes and capabilities per engine', (done) => {
        socketStub.emit('service.routing.availableRoutingModesAndCapabilities', (capabilities) => {
            expect(capabilities).toEqual([
                {
                    engine: 'osrm',
                    modes: ['walking'],
                    methods: ['route', 'mapMatch', 'tableFrom', 'tableTo']
                },
                {
                    engine: 'valhalla',
                    modes: ['walking', 'cycling', 'driving'],
                    methods: ['route', 'tableFrom', 'tableTo', 'isochrone']
                }
            ]);
            done();
        });
    });

    test('Isochrone dispatch selects a capable engine when none is specified', (done) => {
        const parameters = {
            mode: 'walking',
            center: { type: 'Point' as const, coordinates: [-73, 45] },
            distanceContours: [1]
        };
        const result = { features: [] };
        mockedValhallaIsochrone.mockResolvedValueOnce(Status.createOk(result));
        socketStub.emit('service.routing.isochrone', parameters, (status) => {
            expect(mockedValhallaIsochrone).toHaveBeenCalledWith(parameters);
            expect(Status.unwrap(status)).toEqual(result);
            done();
        });
    });

    test('Isochrone errors when no available engine supports it', (done) => {
        mockedValhallaModes.mockReturnValueOnce([]);
        mockedOsrmSupportedCalculations.mockReturnValueOnce(['route', 'mapMatch', 'tableFrom', 'tableTo']);
        mockedValhallaSupportedCalculations.mockReturnValueOnce(['route', 'tableFrom', 'tableTo']);

        socketStub.emit(
            'service.routing.isochrone',
            {
                mode: 'walking',
                center: { type: 'Point' as const, coordinates: [-73, 45] },
                distanceContours: [1]
            },
            (status) => {
                expect(Status.isStatusError(status)).toBe(true);
                expect(mockedValhallaIsochrone).not.toHaveBeenCalled();
                done();
            }
        );
    });

    test('Table from dispatches to Valhalla when requested', (done) => {
        const parameters = {
            mode: 'walking',
            engine: 'valhalla',
            origin: points[0],
            destinations: [points[1]]
        };
        const result = { query: '', durations: [30], distances: [1000] };
        mockedValhallaTableFrom.mockResolvedValueOnce(Status.createOk(result));
        socketStub.emit('service.routing.tableFrom', parameters, (status) => {
            expect(mockedValhallaTableFrom).toHaveBeenCalledWith(parameters);
            expect(Status.unwrap(status)).toEqual(result);
            done();
        });
    });

    test('Table to dispatches to Valhalla when requested', (done) => {
        const parameters = {
            mode: 'walking',
            engine: 'valhalla',
            origins: [points[0]],
            destination: points[1]
        };
        const result = { query: '', durations: [30], distances: [1000] };
        mockedValhallaTableTo.mockResolvedValueOnce(Status.createOk(result));
        socketStub.emit('service.routing.tableTo', parameters, (status) => {
            expect(mockedValhallaTableTo).toHaveBeenCalledWith(parameters);
            expect(Status.unwrap(status)).toEqual(result);
            done();
        });
    });
});

describe('trRouting process manager routes', () => {
    // Options a client could send to control trRouting, they must not be used
    const clientOptions = {
        port: 1234,
        debug: true,
        cacheDirectoryPath: '/path/to/other/cache'
    };

    test('Restart the default process correctly', async () => {
        const restartResponse = { status: 'started' };
        mockedRestart.mockResolvedValueOnce(restartResponse);
        const response = await new Promise((resolve) => socketStub.emit('service.trRouting.restart', resolve));
        expect(mockedRestart).toHaveBeenCalledWith({});
        expect(response).toEqual(restartResponse);
    });

    test('Restart process with error', async () => {
        const message = 'Error restarting process';
        const code = 'CODE';
        const localizedMessage = 'transit:Message';
        const error = new TrError(message, code, localizedMessage);
        mockedRestart.mockRejectedValueOnce(error);
        const status = await new Promise((resolve) => socketStub.emit('service.trRouting.restart', resolve));
        expect(mockedRestart).toHaveBeenCalledWith({});
        expect(Status.isStatusError(status as Status.Status<unknown>)).toBe(true);
        expect((status as any).error).toEqual(message);
    });

    test('Get status of the default process, ignoring the client options', async () => {
        const statusResponse = {
            status: 'started',
            service: 'trRouting',
            name: 'trRouting'
        };
        mockedStatus.mockResolvedValueOnce(statusResponse);
        const response = await new Promise((resolve) => socketStub.emit('service.trRouting.status', clientOptions, resolve));
        expect(mockedStatus).toHaveBeenCalledWith({});
        expect(response).toEqual(statusResponse);
    });

    test('Get status with error', async () => {
        const message = 'Error getting status';
        const code = 'CODE';
        const localizedMessage = 'transit:Message';
        const error = new TrError(message, code, localizedMessage);
        mockedStatus.mockRejectedValueOnce(error);
        const status = await new Promise((resolve) => socketStub.emit('service.trRouting.status', {}, resolve));
        expect(mockedStatus).toHaveBeenCalledWith({});
        expect(Status.isStatusError(status as Status.Status<unknown>)).toBe(true);
        expect((status as any).error).toEqual(message);
    });
});

describe('trRouting routes', () => {

    // It's a stub call, parameters don't have to be complete
    const demandParameters: CsvFileAndMapping = {
        type: 'csv',
        fileAndMapping: {
            csvFile: { location: 'upload', filename: 'myCoolFile.csv', uploadFilename: 'batchRoute.csv' },
            fieldMappings: {
                id: 'trip_id',
                projection: '4326',
                originLat: 'origin_latitude',
                originLon: 'origin_longitude',
                destinationLat: 'dest_latitude',
                destinationLon: 'dest_longitude'
            }
        },
        csvFields: ['trip_id', 'origin_latitude', 'origin_longitude', 'dest_latitude', 'dest_longitude']
    };

    // It's a stub call, parameters don't have to be complete
    const batchAccessMapParameters = {
        calculationName: 'test',
        cpuCount: 1
    };

    const transitAttributes = {
        minWaitingTimeSeconds: 180,
        scenarioId: 'arbitrary',
        routingModes: ['walking']
    };

    test('Batch route correctly', (done) => {
        mockedEnqueue.mockResolvedValueOnce(true);
        mockedRefresh.mockResolvedValueOnce(true);
        socketStub.emit(TrRoutingConstants.BATCH_ROUTE, demandParameters, transitAttributes, '', (status) => {
            expect(Status.isStatusOk(status));
            expect(mockedJobCreate).toHaveBeenCalledTimes(1);
            expect(mockedJobCreate).toHaveBeenCalledWith(expect.objectContaining({
                type: 'batchRoute',
                user_id: 1,
                data: {
                    parameters: {
                        demandAttributes: demandParameters.fileAndMapping.fieldMappings,
                        transitRoutingAttributes: transitAttributes
                    }
                }
            }));
            expect(mockedEnqueue).toHaveBeenCalledTimes(1);
            expect(mockedRefresh).toHaveBeenCalledTimes(1);  
            done();
        });
    });

    test('Batch route with a calculation name', (done) => {
        mockedEnqueue.mockResolvedValueOnce(true);
        mockedRefresh.mockResolvedValueOnce(true);
        socketStub.emit(TrRoutingConstants.BATCH_ROUTE, demandParameters, transitAttributes, 'My calculation', (status) => {
            expect(Status.isStatusOk(status)).toBe(true);
            expect(mockedJobCreate).toHaveBeenCalledTimes(1);
            expect(mockedJobCreate).toHaveBeenCalledWith(expect.objectContaining({
                type: 'batchRoute',
                name: 'My calculation',
                user_id: 1,
                data: {
                    parameters: {
                        demandAttributes: demandParameters.fileAndMapping.fieldMappings,
                        transitRoutingAttributes: transitAttributes
                    }
                }
            }));
            done();
        });
    });

    test('Batch route auto add walking', (done) => {
        const transitAttributesOnlyTransit = {
            minWaitingTimeSeconds: 180,
            scenarioId: 'arbitrary',
            routingModes: ['transit']
        };

        mockedEnqueue.mockResolvedValueOnce(true);
        mockedRefresh.mockResolvedValueOnce(true);
        socketStub.emit(TrRoutingConstants.BATCH_ROUTE, demandParameters, transitAttributesOnlyTransit, '', (status) => {
            expect(Status.isStatusOk(status));
            expect(mockedJobCreate).toHaveBeenCalledTimes(1);
            expect(mockedJobCreate).toHaveBeenCalledWith(expect.objectContaining({
                type: 'batchRoute',
                user_id: 1,
                data: {
                    parameters: {
                        demandAttributes: demandParameters.fileAndMapping.fieldMappings,
                        transitRoutingAttributes: {
                            minWaitingTimeSeconds: 180,
                            scenarioId: 'arbitrary',
                            routingModes: ['transit','walking']
                        },
                    }
                }
            }));
            expect(mockedEnqueue).toHaveBeenCalledTimes(1);
            expect(mockedRefresh).toHaveBeenCalledTimes(1);
            done();
        });
    });

    test('Batch route with error', (done) => {
        const message = 'Error routing batch';
        const code = 'CODE';
        const localizedMessage = 'transit:Message';
        const error = new TrError(message, code, localizedMessage);
        mockedEnqueue.mockRejectedValueOnce(error);
        socketStub.emit(TrRoutingConstants.BATCH_ROUTE, demandParameters, transitAttributes, '', function (status) {
            expect(Status.isStatusError(status)).toBe(true);
            expect((status as any).error).toEqual(message);
            expect(mockedJobCreate).toHaveBeenCalledTimes(1);
            expect(mockedJobCreate).toHaveBeenCalledWith(expect.objectContaining({
                type: 'batchRoute',
                user_id: 1,
                data: {
                    parameters: {
                        demandAttributes: demandParameters.fileAndMapping.fieldMappings,
                        transitRoutingAttributes: transitAttributes
                    }
                }
            }));
            expect(mockedEnqueue).toHaveBeenCalledTimes(1);
            done();
        });
    });

    test('Batch access map correctly', (done) => {
        mockedEnqueue.mockResolvedValueOnce(true);
        mockedRefresh.mockResolvedValueOnce(true);
        socketStub.emit(TrRoutingConstants.BATCH_ACCESS_MAP, batchAccessMapParameters, transitAttributes, (status) => {
            expect(Status.isStatusOk(status));
            expect(mockedJobCreate).toHaveBeenCalledTimes(1);
            expect(mockedJobCreate).toHaveBeenCalledWith(expect.objectContaining({
                user_id: 1,
                type: 'batchAccessMap',
                name: batchAccessMapParameters.calculationName,
                data: {
                    parameters: {
                        batchAccessMapAttributes: batchAccessMapParameters,
                        accessMapAttributes: transitAttributes
                    }
                }
            }));
            expect(mockedEnqueue).toHaveBeenCalledTimes(1);
            expect(mockedRefresh).toHaveBeenCalledTimes(1);
            done();
        });
    });

    test('Batch access map with error', (done) => {
        const message = 'Error calculating batch access map';
        const code = 'CODE';
        const localizedMessage = 'transit:Message';
        const error = new TrError(message, code, localizedMessage);
        mockedEnqueue.mockRejectedValueOnce(error);
        socketStub.emit(TrRoutingConstants.BATCH_ACCESS_MAP, batchAccessMapParameters, transitAttributes, function (status) {
            expect(Status.isStatusError(status)).toBe(true);
            expect((status as any).error).toEqual(message);
            expect(mockedJobCreate).toHaveBeenCalledTimes(1);
            expect(mockedJobCreate).toHaveBeenCalledWith(expect.objectContaining({
                user_id: 1,
                type: 'batchAccessMap',
                name: batchAccessMapParameters.calculationName,
                data: {
                    parameters: {
                        batchAccessMapAttributes: batchAccessMapParameters,
                        accessMapAttributes: transitAttributes
                    }
                }
            }));
            expect(mockedEnqueue).toHaveBeenCalledTimes(1);
            done();
        });
    });

});

describe('accessibility map calculation routes', () => {

    // Parameter to pass to socket route for `accessibility map`
    const accessibilytMapCalculationAttributes = {
        locationGeojson: TestUtils.makePoint([-73, 45]),
        scenarioId: 'abc',
        id: 'abcdef',
        data: {},
        arrivalTimeSecondsSinceMidnight: 25200,
        maxTotalTravelTimeSeconds: 1800,
        minWaitingTimeSeconds: 120,
        maxAccessEgressTravelTimeSeconds: 180,
        maxTransferTravelTimeSeconds: 120,
        deltaSeconds: 180,
        deltaIntervalSeconds: 60
    };
    const options = {
        port: 4000,
        additionalProperties: { foo: 'bar' }
    }

    test('Accessibility map correct', (done) => {
        const results = {
            polygons: { type: 'FeatureCollection' as const, features: [] },
            strokes: { type: 'FeatureCollection' as const, features: [] },
            resultByNode: undefined
        };
        mockedCalculateMapWithPolygon.mockResolvedValueOnce(results);
        socketStub.emit('accessibiliyMap.calculateWithPolygons', accessibilytMapCalculationAttributes, options, (response) => {
            expect(Status.isStatusOk(response)).toBe(true);
            expect(mockedCalculateMapWithPolygon).toHaveBeenCalledWith(
                accessibilytMapCalculationAttributes,
                options,
                socketStub
            );
            expect(response).toEqual(Status.createOk(results));
            done();
        });
    });

    test('Accessibility map with error', (done) => {
        const message = 'Error routing transit';
        const code = 'CODE';
        const localizedMessage = 'transit:Message';
        const error = new TrError(message, code, localizedMessage);
        mockedCalculateMapWithPolygon.mockRejectedValueOnce(error);
        socketStub.emit('accessibiliyMap.calculateWithPolygons', accessibilytMapCalculationAttributes, options, function (status) {
            expect(mockedCalculateMapWithPolygon).toHaveBeenCalledWith(
                accessibilytMapCalculationAttributes,
                options,
                socketStub
            );
            expect(Status.isStatusError(status)).toBe(true);
            expect((status as any).error).toEqual(message);
            done();
        });
    });

});
