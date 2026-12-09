/*
 * Copyright 2022, Polytechnique Montreal and contributors
 *
 * This file is licensed under the MIT License.
 * License text available at https://opensource.org/licenses/MIT
 */
import type { EventEmitter } from 'events';
import type osrm from 'osrm';
import fs from 'fs';

import { isSocketIo } from './socketUtils';
import serverConfig from 'chaire-lib-backend/lib/config/server.config';
import trRoutingProcessManager from 'chaire-lib-backend/lib/utils/processManagers/TrRoutingProcessManager';
import osrmProcessManager from 'chaire-lib-backend/lib/utils/processManagers/OSRMProcessManager';
import osrmService from 'chaire-lib-backend/lib/utils/osrm/OSRMService';
import valhallaService from 'chaire-lib-backend/lib/utils/valhalla/ValhallaService';
import { getAvailableRoutingCapabilities } from 'chaire-lib-backend/lib/utils/routing/RoutingCapabilities';
import { TrRoutingConstants } from 'chaire-lib-common/lib/api/TrRouting';
import { DEFAULT_ROUTING_ENGINE } from 'chaire-lib-common/lib/services/routing/RoutingServiceManager';
import type {
    OSRMMatchOptions,
} from 'chaire-lib-common/lib/api/Routing';
import type * as RoutingService from 'chaire-lib-common/lib/services/routing/RoutingService';

import type { AccessibilityMapAttributes } from 'transition-common/lib/services/accessibilityMap/TransitAccessibilityMapRouting';
import type {
    BatchRoutingOdDemandFromCsvAttributes,
    TransitDemandFromCsvAccessMapAttributes
} from 'transition-common/lib/services/transitDemand/types';
import { TransitOdDemandFromCsv } from 'transition-common/lib/services/transitDemand/TransitOdDemandFromCsv';

import * as Status from 'chaire-lib-common/lib/utils/Status';
import TrError from 'chaire-lib-common/lib/utils/TrError';
import { ExecutableJob } from '../services/executableJob/ExecutableJob';
import { directoryManager } from 'chaire-lib-backend/lib/utils/filesystem/directoryManager';
import type { BatchRouteJobType } from '../services/transitRouting/BatchRoutingJob';
import type { BatchCalculationParameters } from 'transition-common/lib/services/batchCalculation/types';
import type { fileKey } from 'transition-common/lib/services/jobs/Job';
import type {
    TransitMapCalculationOptions,
    TransitMapColorOptions
} from 'transition-common/lib/services/accessibilityMap/types';
import { TransitAccessibilityMapCalculator } from '../services/accessibilityMap/TransitAccessibilityMapCalculator';
import type {
    TransitAccessibilityMapWithPolygonResult,
    TransitAccessibilityMapComparisonResult
} from 'transition-common/lib/services/accessibilityMap/TransitAccessibilityMapResult';
import { ExecutableJobUtils } from '../services/executableJob/ExecutableJobUtils';

// TODO The socket routes should validate parameters as even typescript cannot guarantee the types over the network
// TODO Add more unit tests as the called methods are cleaned up
export default function (socket: EventEmitter, userId?: number) {
    socket.on('service.osrmRouting.routingModeIsAvailable', async (parameters, callback) => {
        callback(await osrmProcessManager.routingModeIsAvailable(parameters.mode));
    });

    socket.on(
        'service.routing.availableRoutingModesAndCapabilities',
        async (callback: (capabilities: RoutingService.RoutingEngineCapabilities[]) => void) => {
            callback(await getAvailableRoutingCapabilities());
        }
    );

    socket.on(
        'service.routing.route',
        async (
            parameters: RoutingService.RouteParameters,
            callback: (status: Status.Status<osrm.RouteResults>) => void
        ) => {
            try {
                const engine = parameters.engine ?? DEFAULT_ROUTING_ENGINE;
                let routingResults: Status.Status<osrm.RouteResults>;
                switch (engine) {
                    case 'osrm':
                    case 'engineCustom':
                        routingResults = await osrmService.route(parameters);
                        break;
                    case 'valhalla':
                        routingResults = await valhallaService.route(parameters);
                        break;
                    default:
                        callback(Status.createError(`Unsupported routing engine: ${engine}`));
                        return;
                }
                callback(routingResults);
            } catch (error) {
                console.error(error);
                callback(
                    Status.createError(
                        TrError.isTrError(error) ? error.message : 'Error routing points'
                    )
                );
            }
        }
    );
        
    socket.on(
        'service.routing.isochrone',
        async (
            parameters: RoutingService.IsochroneParameters,
            callback: (status: Status.Status<RoutingService.IsochroneResults>) => void
        ) => {
            try {
                let engine = parameters.engine;
                if (!engine) {
                    const capabilities = await getAvailableRoutingCapabilities();
                    engine = capabilities.find(
                        ({ modes, methods }) =>
                            modes.includes(parameters.mode) && methods.includes('isochrone')
                    )?.engine;
                }

                if (!engine) {
                    callback(Status.createError('No routing engine supports isochrone calculation'));
                    return;
                }

                let results: Status.Status<RoutingService.IsochroneResults>;
                switch (engine) {
                    case 'valhalla':
                        results = await valhallaService.isochrone(parameters);
                        break;
                    case 'osrm':
                    case 'engineCustom':
                    default:
                        callback(Status.createError(`Unsupported routing engine for isochrone calculation: ${engine}`));
                        return;
                }
                callback(results);
            } catch (error) {
                console.error(error);
                callback(
                    Status.createError(
                        TrError.isTrError(error) ? error.message : 'Error calculating isochrone'
                    )
                );
            }
        }
    );

    socket.on(
        'service.routing.tableFrom',
        async (
            parameters: RoutingService.TableFromParameters,
            callback: (status: Status.Status<RoutingService.TableResults>) => void
        ) => {
            try {
                const engine = parameters.engine ?? DEFAULT_ROUTING_ENGINE;
                let result: Status.Status<RoutingService.TableResults>;
                switch (engine) {
                    case 'osrm':
                    case 'engineCustom':
                        result = await osrmService.tableFrom(parameters);
                        break;
                    case 'valhalla':
                        result = await valhallaService.tableFrom(parameters);
                        break;
                    default:
                        callback(Status.createError(`Unsupported routing engine: ${engine}`));
                        return;
                }
                callback(result);
            } catch (error) {
                console.error(error);
                callback(
                    Status.createError(
                        TrError.isTrError(error) ? error.message : 'Error getting table from'
                    )
                );
            }
        }
    );

    socket.on(
        'service.routing.tableTo',
        async (
            parameters: RoutingService.TableToParameters,
            callback: (status: Status.Status<RoutingService.TableResults>) => void
        ) => {
            try {
                const engine = parameters.engine ?? DEFAULT_ROUTING_ENGINE;
                let result: Status.Status<RoutingService.TableResults>;
                switch (engine) {
                    case 'osrm':
                    case 'engineCustom':
                        result = await osrmService.tableTo(parameters);
                        break;
                    case 'valhalla':
                        result = await valhallaService.tableTo(parameters);
                        break;
                    default:
                        callback(Status.createError(`Unsupported routing engine: ${engine}`));
                        return;
                }
                callback(result);
            } catch (error) {
                console.error(error);
                callback(
                    Status.createError(
                        TrError.isTrError(error) ? error.message : 'Error getting table to'
                    )
                );
            }
        }
    );

    // TODO: Better type the match method and the status in the callback (see PR #1719)
    socket.on(
        'service.osrmRouting.match',
        async (parameters: OSRMMatchOptions, callback: (status: unknown) => void) => {
            try {
                const routingResults = await osrmService.match(parameters);
                callback(routingResults);
            } catch (error) {
                console.error(error);
                callback(Status.createError(TrError.isTrError(error) ? error.message : 'Error matching points'));
            }
        }
    );

    // Any user can restart trRouting when it has issues, but only the default
    // instance, with the server's configuration, so it takes no parameters.
    socket.on('service.trRouting.restart', async (callback) => {
        try {
            const response = await trRoutingProcessManager.restart({});
            if (response.status === 'started' && isSocketIo(socket)) {
                socket.broadcast.emit('service.trRouting.started');
            }
            callback(response);
        } catch (error) {
            console.error(error);
            callback(Status.createError(TrError.isTrError(error) ? error.message : error));
        }
    });

    // Status of the default trRouting instance
    socket.on('service.trRouting.status', async (_parameters, callback) => {
        try {
            const response = await trRoutingProcessManager.status({});
            callback(response);
        } catch (error) {
            console.error(error);
            callback(Status.createError(TrError.isTrError(error) ? error.message : error));
        }
    });

    socket.on(
        'accessibiliyMap.calculateWithPolygons',
        async (
            routingAttributes: AccessibilityMapAttributes,
            options: TransitMapCalculationOptions,
            callback: (status: Status.Status<TransitAccessibilityMapWithPolygonResult>) => void
        ) => {
            try {
                const resultsWithPolygon = await TransitAccessibilityMapCalculator.calculateWithPolygons(
                    routingAttributes,
                    options,
                    socket
                );
                callback(Status.createOk(resultsWithPolygon));
            } catch (error) {
                console.error(error);
                callback(
                    Status.createError(
                        error instanceof Error ? error.message : 'Error occurred while calculating route'
                    )
                );
            }
        }
    );

    // With two received accessibilty maps, calculate their intersections and differences, and send the result back to the frontend.
    socket.on(
        'accessibiliyMap.calculateComparison',
        async (
            result1: GeoJSON.FeatureCollection<GeoJSON.MultiPolygon>,
            result2: GeoJSON.FeatureCollection<GeoJSON.MultiPolygon>,
            numberOfPolygons: number,
            colors: TransitMapColorOptions,
            callback: (status: Status.Status<TransitAccessibilityMapComparisonResult[]>) => void
        ) => {
            try {
                const finalMap = await TransitAccessibilityMapCalculator.getMapComparison(
                    result1,
                    result2,
                    numberOfPolygons,
                    colors
                );
                callback(Status.createOk(finalMap));
            } catch (error) {
                console.error(error);
                callback(
                    Status.createError(
                        error instanceof Error
                            ? error.message
                            : 'Error occurred while calculating the comparison of accessibility maps.'
                    )
                );
            }
        }
    );

    // These routes create tasks, which need to be associated to a user. If
    // there is no userId here, it means the socket routes are set from CLI and
    // it can't run these tasks now.
    if (userId !== undefined) {
        socket.on(
            TrRoutingConstants.BATCH_ROUTE,
            async (
                parameters: BatchRoutingOdDemandFromCsvAttributes,
                transitRoutingAttributes: BatchCalculationParameters,
                calculationName: string,
                callback
            ) => {
                try {
                    socket.emit('progress', { name: 'BatchRouting', progress: null });
                    const inputFiles: {
                        [Property in keyof BatchRouteJobType[fileKey]]?:
                            string | { filepath: string; renameTo: string };
                    } = {};
                    inputFiles.input = await ExecutableJobUtils.prepareJobFiles(
                        parameters.fileAndMapping.csvFile,
                        userId
                    );

                    // Force add walking when selecting transit mode, so we can check if walking is better
                    // TODO Consider doing that in the frontend, as a forceful suggestion to the user instead
                    // forcing it for all use cases.
                    const baseRoutingAttributes = transitRoutingAttributes;
                    const modes = baseRoutingAttributes.routingModes || [];
                    const routingModesForCalc =
                        modes.includes('transit') && !modes.includes('walking')
                            ? [...modes, 'walking' as const]
                            : modes;

                    // TODO Handle the input file and add it to the task
                    const job: ExecutableJob<BatchRouteJobType> = await ExecutableJob.createJob({
                        user_id: userId,
                        type: 'batchRoute',
                        name: calculationName,
                        data: {
                            parameters: {
                                demandAttributes: parameters.fileAndMapping.fieldMappings,
                                transitRoutingAttributes: {
                                    ...baseRoutingAttributes,
                                    routingModes: routingModesForCalc
                                }
                            }
                        },
                        inputFiles
                    });
                    await job.enqueue();
                    await job.refresh();
                    // TODO Do a quick return with task detail instead of waiting for task to finish
                    callback(Status.createOk(job.attributes.data.results));
                } catch (error) {
                    console.error(error);
                    callback(Status.createError(TrError.isTrError(error) ? error.message : error));
                }
            }
        );

        socket.on(
            TrRoutingConstants.BATCH_ROUTE_REPLAY,
            async (
                jobId: number,
                callback: (
                    status: Status.Status<{
                        parameters: BatchCalculationParameters;
                        demand: BatchRoutingOdDemandFromCsvAttributes;
                        calculationName?: string;
                    }>
                ) => void
            ) => {
                try {
                    const job = await ExecutableJob.loadTask(jobId);
                    if (job.attributes.type !== 'batchRoute') {
                        throw 'Requested job is not a batchRoute job';
                    }
                    const batchRouteJob = job as ExecutableJob<BatchRouteJobType>;
                    const attributes = batchRouteJob.attributes.data.parameters;
                    if (attributes.demandAttributes.originLat === undefined) {
                        // Demand attribute format has changed, jobs using the old format cannot be re-run automatically.
                        // FIXME Consider a conversion path later if necessary
                        throw 'Demand attributes have changed, this job cannot be re-run';
                    }
                    const demandAttributes = {
                        type: 'csv' as const,
                        fileAndMapping: {
                            csvFile: {
                                location: 'job' as const,
                                jobId,
                                fileKey: 'input' as const
                            },
                            fieldMappings: attributes.demandAttributes
                        },
                        csvFields: []
                    };
                    const filePath = batchRouteJob.getInputFilePath();
                    const demand = new TransitOdDemandFromCsv(demandAttributes);
                    const csvFileStream = fs.createReadStream(filePath);
                    await demand.setCsvFileFromStream(csvFileStream, {
                        location: 'job' as const,
                        jobId,
                        fileKey: 'input' as const
                    });

                    callback(
                        Status.createOk({
                            parameters: attributes.transitRoutingAttributes,
                            demand: demand.getCurrentFileAndMapping()!,
                            calculationName: batchRouteJob.attributes.name
                        })
                    );
                } catch (error) {
                    console.error(error);
                    callback(Status.createError(TrError.isTrError(error) ? error.message : error));
                }
            }
        );

        socket.on(
            TrRoutingConstants.BATCH_ACCESS_MAP,
            async (
                parameters: TransitDemandFromCsvAccessMapAttributes,
                accessMapAttributes: AccessibilityMapAttributes,
                callback
            ) => {
                try {
                    socket.emit('progress', { name: 'BatchAccessMap', progress: null });
                    // TODO Handle the input file and add it to the task
                    const job = await ExecutableJob.createJob({
                        user_id: userId,
                        type: 'batchAccessMap',
                        name: parameters.calculationName,
                        data: {
                            parameters: {
                                batchAccessMapAttributes: parameters,
                                accessMapAttributes
                            }
                        },
                        inputFiles: {
                            input: `${directoryManager.userDataDirectory}/${userId}/imports/batchAccessMap.csv`
                        }
                    });
                    await job.enqueue();
                    await job.refresh();
                    // TODO Do a quick return with task detail instead of waiting for task to finish
                    callback(Status.createOk(job.attributes.data.results));
                } catch (error) {
                    console.error(error);
                    callback(Status.createError(TrError.isTrError(error) ? error.message : error));
                }
            }
        );
    }

    socket.on('service.parallelThreadCount', (callback: (response: { count: number }) => void) => {
        callback({
            count: serverConfig.maxParallelCalculators
        });
    });
}
