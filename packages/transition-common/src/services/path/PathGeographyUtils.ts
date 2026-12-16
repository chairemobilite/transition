/*
 * Copyright 2022, Polytechnique Montreal and contributors
 *
 * This file is licensed under the MIT License.
 * License text available at https://opensource.org/licenses/MIT
 */
import _cloneDeep from 'lodash/cloneDeep';
import _get from 'lodash/get';
import * as turf from '@turf/turf';

import Preferences from 'chaire-lib-common/lib/config/Preferences';
import routingServiceManager from 'chaire-lib-common/lib/services/routing/RoutingServiceManager';
import type { Feature, FeatureCollection, Point } from 'geojson';
import type { MapMatchingResults, RoutingService } from 'chaire-lib-common/lib/services/routing/RoutingService';
import type { RoutingMode } from 'chaire-lib-common/lib/config/routingModes';
import * as Status from 'chaire-lib-common/lib/utils/Status';
import serviceLocator from 'chaire-lib-common/lib/utils/ServiceLocator';
import {
    buildRoutedPathGeometry,
    generatePathGeographyFromRouting,
    hasRoutedSegmentDurations
} from './PathGeographyGenerator';
import type { SegmentChangeInfo, SegmentDuration } from './PathTypes';
import type { CurveSegmentDurationsRequest } from './railCurves/types';
import { isRailMode } from '../line/types';
import { kphToMps } from 'chaire-lib-common/lib/utils/PhysicsUtils';
import { ceilToPositiveInteger } from 'chaire-lib-common/lib/utils/MathUtils';

/*
DEFAULT_MIN_MATCHING_TIMESTAMP is the minimum interval between timestamps for the matching routing (using OSRM).
This seems to be the minimum value for which we can match correctly with long segments between nodes.
TODO: analyze OSRM matching algorithm to find a better value or make sure it never fails for our usage
DEFAULT_ROUTING_SPEED_MPS is another arbitrary speed for matching which makes it not fail. Needs investigation.
*/
const DEFAULT_MIN_MATCHING_TIMESTAMP = 500; // can be overriden by data.minMatchingTimestamp, in seconds
const DEFAULT_ROUTING_SPEED_MPS = 20;
const DEFAULT_WAYPOINT_RADIUS_METERS = 15;

export interface PathGeographyResults {
    direct: MapMatchingResults;
    points: FeatureCollection<Point>;
    segmentResults: MapMatchingResults[];
}

class PathGeographyUtils {
    calculateBirdDistanceDuration = (
        from: Feature<Point>,
        to: Feature<Point>,
        defaultRunningSpeedMps: number
    ): number => {
        const lineWithPrevious = turf.lineString([from.geometry.coordinates, to.geometry.coordinates]);
        const lineWithPreviousLength = turf.length(lineWithPrevious, { units: 'meters' });
        // Using a default speed of 15 km/h seems just fine with map matching (faster speeds makes osrm fails to find some routes):
        return ceilToPositiveInteger(lineWithPreviousLength / Math.max(defaultRunningSpeedMps, kphToMps(15)));
    };

    initializePointGeojsonCollection = (): FeatureCollection<Point> => {
        return { type: 'FeatureCollection', features: [] };
    };

    prepareNodesAndWaypoints = (
        path: any,
        defaultRunningSpeedMps: number,
        routingEngine = 'engine'
    ): FeatureCollection<Point> => {
        const nodeIds = path.get('nodes', []);
        const nodeTypes = path.getData('nodeTypes', []);
        // Modes such as gondola keep a straight cable between stations.
        const ignoreWaypoints = path.allowsWaypoints() === false;
        const waypoints = ignoreWaypoints ? [] : path.getData('waypoints', []);
        const waypointTypes = ignoreWaypoints ? [] : path.getData('waypointTypes', []);

        // prepare matching query:
        const nodesAndWaypointsGeojsons: FeatureCollection<Point> = this.initializePointGeojsonCollection();
        const defaultRoutingRadiusMeters = Preferences.current.transit.nodes.defaultRoutingRadiusMeters;

        // if activated: force temporary increase the nodes routing radius for this path calculation if the existing shape is not passing through it at some nodes:
        // TODO: test this
        const distancesForNodeIdsWithRoutingRadiusTooSmallForPathShape =
            routingEngine === 'engine' &&
            (path.getData('from_gtfs', false) || path.getData('increaseRoutingRadiiToIncludeExistingPathShape', false))
                ? path.getDistancesForNodeIdsWithRoutingRadiusTooSmallForPathShape()
                : [];
        let currentTime = 0;
        // increment each node coordinates and radii (radiuses):
        nodeIds.forEach((nodeId, nodeIndex) => {
            // Copy the node
            const nodeGeojson = _cloneDeep(path._collectionManager.get('nodes').getById(nodeId)) as Feature<Point>;
            const nodeProperties = nodeGeojson.properties || {};
            nodeGeojson.properties = nodeProperties;
            nodeProperties.isNode = true;
            // Some other type like manual may have been specified
            nodeProperties.type = nodeTypes[nodeIndex] || routingEngine;
            const nodeRoutingRadius = _get(nodeGeojson, 'properties.routing_radius_meters', defaultRoutingRadiusMeters);
            nodeProperties.radius = Math.min(
                200,
                distancesForNodeIdsWithRoutingRadiusTooSmallForPathShape[nodeId]
                    ? distancesForNodeIdsWithRoutingRadiusTooSmallForPathShape[nodeId] + 5 // add a 5m buffer to make sure we have enough margin for map matching
                    : nodeRoutingRadius
            );
            // Calculate approximate timestamp to reach this point
            // timestamps are a bit arbitrary since we do not match a real GPS trace.
            if (nodeIndex !== 0) {
                currentTime += Math.max(
                    path.getData('minMatchingTimestamp', DEFAULT_MIN_MATCHING_TIMESTAMP),
                    this.calculateBirdDistanceDuration(
                        nodesAndWaypointsGeojsons.features[nodesAndWaypointsGeojsons.features.length - 1],
                        nodeGeojson,
                        DEFAULT_ROUTING_SPEED_MPS
                    )
                );
            }
            nodeProperties.timestamp = currentTime;
            nodesAndWaypointsGeojsons.features.push(nodeGeojson);

            // get waypoints between this node and next:
            if (waypoints[nodeIndex]) {
                waypoints[nodeIndex].forEach((waypoint, waypointIndex) => {
                    const waypointFeature = turf.point(waypoint, {
                        isNode: false,
                        type: waypointTypes[nodeIndex][waypointIndex],
                        radius: DEFAULT_WAYPOINT_RADIUS_METERS
                    } as { [name: string]: any });
                    currentTime += Math.max(
                        path.getData('minMatchingTimestamp', DEFAULT_MIN_MATCHING_TIMESTAMP),
                        this.calculateBirdDistanceDuration(
                            nodesAndWaypointsGeojsons.features[nodesAndWaypointsGeojsons.features.length - 1],
                            waypointFeature,
                            DEFAULT_ROUTING_SPEED_MPS
                        )
                    );
                    waypointFeature.properties = waypointFeature.properties || {};
                    waypointFeature.properties.timestamp = currentTime;
                    nodesAndWaypointsGeojsons.features.push(waypointFeature);
                });
            }
        });
        return nodesAndWaypointsGeojsons;
    };

    shouldPathUpdate = (path: any): boolean => {
        const nodeIds = path.get('nodes', []);
        const waypoints = path.getData('waypoints', []);
        const waypointTypes = path.getData('waypointTypes', []);

        for (let i = 0, count = nodeIds.length; i < count; i++) {
            if (!waypoints[i]) {
                waypoints[i] = [];
            }
            if (!waypointTypes[i]) {
                waypointTypes[i] = [];
            }
        }

        path.attributes.data.waypoints = waypoints;
        path.attributes.data.waypointTypes = waypointTypes;

        // Modes that disallow waypoints must not be routed from a leftover shape point.
        const hasWaypoint = path.allowsWaypoints() !== false && waypoints[0] && waypoints[0].length > 0;
        // There is less than 1 node and no waypoints, empty the path
        if (nodeIds.length < 2 && !hasWaypoint) {
            return false;
        }

        const line = path.getLine();

        // Can't update geography if there's no line or no node
        return line && path._collectionManager.get('nodes');
    };

    getRoutingSegments = (
        nodesAndWaypointsGeojsons: FeatureCollection<Point>,
        routingEngine: string
    ): { routingType: string; geojson: FeatureCollection<Point> }[] => {
        const routingSegments: { routingType: string; geojson: FeatureCollection<Point> }[] = [];
        let routingSegmentGeojson: FeatureCollection<Point> = this.initializePointGeojsonCollection();
        let lastRoutingType = routingEngine;

        nodesAndWaypointsGeojsons.features.forEach((geojson, _geojsonIndex) => {
            const nodeRoutingType = routingEngine === 'manual' ? 'manual' : geojson.properties?.type || lastRoutingType;

            if (nodeRoutingType !== lastRoutingType && routingSegmentGeojson.features.length > 0) {
                // Save current segment and create a new one, adding the last point from previous segment
                const lastGeojson = routingSegmentGeojson.features[routingSegmentGeojson.features.length - 1];
                routingSegments.push({ routingType: lastRoutingType, geojson: routingSegmentGeojson });
                routingSegmentGeojson = this.initializePointGeojsonCollection();
                routingSegmentGeojson.features.push(lastGeojson);
            }
            routingSegmentGeojson.features.push(geojson);
            lastRoutingType = nodeRoutingType;
        });

        if (routingSegmentGeojson.features.length > 0) {
            routingSegments.push({ routingType: lastRoutingType, geojson: routingSegmentGeojson });
        }

        return routingSegments;
    };

    routeSegments = async (
        routingSegments: { routingType: string; geojson: FeatureCollection<Point> }[],
        routingMode: RoutingMode,
        defaultRunningSpeedMps: number
    ): Promise<MapMatchingResults[]> => {
        const matchings: MapMatchingResults[] = [];

        await Promise.allSettled(
            routingSegments.map(async (routingSegment, routingSegmentIndex) => {
                try {
                    const routingService = routingServiceManager.getRoutingServiceForEngine(routingSegment.routingType);
                    const routingResult = await routingService.mapMatch({
                        mode: routingMode,
                        points: routingSegment.geojson,
                        defaultRunningSpeed: defaultRunningSpeedMps
                    });
                    matchings[routingSegmentIndex] = routingResult;
                } catch (error) {
                    console.error('error routing segment %d: %s', routingSegmentIndex, error);
                    matchings[routingSegmentIndex] = {
                        tracepoints: routingSegment.geojson.features.map(() => null),
                        matchings: []
                    };
                }
                return matchings[routingSegmentIndex];
            })
        );
        return matchings;
    };

    getTerminalGeojson = (nodesAndWaypointsGeojsons: FeatureCollection<Point>): FeatureCollection<Point> => {
        return {
            type: 'FeatureCollection',
            features: [
                nodesAndWaypointsGeojsons.features[0],
                nodesAndWaypointsGeojsons.features[nodesAndWaypointsGeojsons.features.length - 1]
            ]
        };
    };

    getErrorsForDirectPath(nodesAndWaypointsGeojsons: FeatureCollection<Point>, error: { [key: string]: any } = {}) {
        const nodesWithErrors: Feature[] = [];
        const waypointsWithErrors: Feature[] = [];
        const firstPoint = nodesAndWaypointsGeojsons.features[0];
        if (firstPoint.properties?.isNode) {
            nodesWithErrors.push(firstPoint);
        } else {
            waypointsWithErrors.push(firstPoint);
        }
        const lastPoint = nodesAndWaypointsGeojsons.features[nodesAndWaypointsGeojsons.features.length - 1];
        if (lastPoint.properties?.isNode) {
            nodesWithErrors.push(lastPoint);
        } else {
            waypointsWithErrors.push(lastPoint);
        }
        const pointErrors: { nodes: Feature[]; waypoints: Feature[]; error?: string } = {
            nodes: nodesWithErrors,
            waypoints: waypointsWithErrors
        };
        if (error.error) {
            pointErrors.error = error.error;
        }
        return pointErrors;
    }

    private async getDirectPath(
        routingService: RoutingService,
        routingMode: RoutingMode,
        defaultRunningSpeedMps: number,
        nodesAndWaypointsGeojsons: FeatureCollection<Point>
    ) {
        try {
            const terminals = this.getTerminalGeojson(nodesAndWaypointsGeojsons);
            const shouldUseManual =
                terminals.features.find((feature) => feature.properties?.type === 'manual') !== undefined;
            const directPathRoutingService = shouldUseManual
                ? routingServiceManager.getRoutingServiceForEngine('manual')
                : routingService;
            const directPath = await directPathRoutingService.mapMatch({
                mode: routingMode,
                defaultRunningSpeed: defaultRunningSpeedMps,
                points: terminals
            });
            return directPath;
        } catch (error) {
            // TODO Why is the error type an object? Investigate if we can have something more generic (or not)
            throw this.getErrorsForDirectPath(nodesAndWaypointsGeojsons, error as any);
        }
    }

    public getPathGeography = async (path: any): Promise<PathGeographyResults | false> => {
        if (!this.shouldPathUpdate(path)) {
            return false;
        }

        const routingEngine = path.getData('routingEngine');
        const routingMode = path.getData('routingMode');
        const routingService = routingServiceManager.getRoutingServiceForEngine(routingEngine);
        const defaultRunningSpeedMps = kphToMps(path.getData('defaultRunningSpeedKmH', 15));

        /*if (!routingMode || !routingEngine)
        {
            path.attributes.data.geographyErrors = { error: 'transit:transitPath:errors:routingModeNecessary'};
        }*/
        const nodesAndWaypointsGeojsons = this.prepareNodesAndWaypoints(path, defaultRunningSpeedMps, routingEngine);

        try {
            // The direct path serves as the base to compare with the route
            const directPath = await this.getDirectPath(
                routingService,
                routingMode,
                defaultRunningSpeedMps,
                nodesAndWaypointsGeojsons
            );
            const routingSegments = this.getRoutingSegments(nodesAndWaypointsGeojsons, routingEngine);
            const routingResults = await this.routeSegments(routingSegments, routingMode, defaultRunningSpeedMps);

            return { direct: directPath, points: nodesAndWaypointsGeojsons, segmentResults: routingResults };
        } catch (error) {
            if ((error as any).nodes) {
                path.attributes.data.routingFailed = true;
                path.attributes.data.geographyErrors = error;
            }
            return false;
        }
    };
}

export const pathGeographyUtils = new PathGeographyUtils();

/**
 * Drop stored waypoints once geography generation has finished for a mode that
 * does not accept them. Gondola cables are a straight line between stations, so
 * leftover shape points would no longer match the geometry.
 * Editing methods leave those points in place until this runs.
 * @param path Path whose geography was just generated
 */
const dropWaypointsWhenDisallowed = (path: {
    allowsWaypoints: () => boolean;
    attributes: { nodes?: unknown[]; data: { waypoints: unknown[][]; waypointTypes: unknown[][] } };
}): void => {
    if (path.allowsWaypoints()) {
        return;
    }
    const nodeCount = path.attributes.nodes?.length ?? 0;
    path.attributes.data.waypoints = Array.from({ length: nodeCount }, () => []);
    path.attributes.data.waypointTypes = Array.from({ length: nodeCount }, () => []);
};

/**
 * Request from the server the travel time of each segment of a rail path, with the speed limits of
 * its curves, when the path applies them (see `applyRailCurveSpeedLimits`).
 *
 * @param path Path whose geography is being generated
 * @param points The points by which the path passes, nodes and waypoints
 * @param segmentResults The map matching results
 * @returns The duration of each node-to-node segment, or `undefined` when the path does not apply
 * the curve speed limits
 * @throws The error of the server, or a TrError if the routing did not match a point
 */
const getCurveSegmentDurations = async (
    path: any,
    points: FeatureCollection<Point>,
    segmentResults: MapMatchingResults[]
): Promise<SegmentDuration[] | undefined> => {
    if (path.getData('applyRailCurveSpeedLimits') !== true) {
        return undefined;
    }
    const mode = path.getMode();
    if (!isRailMode(mode) || hasRoutedSegmentDurations(path)) {
        return undefined;
    }
    const { coordinates, nodeSegments, trailingSegment } = buildRoutedPathGeometry(path, points, segmentResults);
    // A path with a single node and waypoints has a geometry, but no segment to time
    if (nodeSegments.length === 0) {
        return undefined;
    }
    // The last node is where the trailing segment starts, or the end of the path
    const lastNodeCoordinateIndex = trailingSegment?.coordinatesStartIndex ?? coordinates.length - 1;
    const request: CurveSegmentDurationsRequest = {
        coordinates: coordinates.slice(0, lastNodeCoordinateIndex + 1),
        stopCoordinateIndices: [
            ...nodeSegments.map((segment) => segment.coordinatesStartIndex),
            lastNodeCoordinateIndex
        ],
        mode,
        runningSpeedKmH: path.getData('defaultRunningSpeedKmH'),
        accelerationMps2: path.getData('defaultAcceleration'),
        decelerationMps2: path.getData('defaultDeceleration')
    };
    const status = await new Promise<Status.Status<SegmentDuration[]>>((resolve) =>
        serviceLocator.socketEventManager.emit('transitPaths.curveSegmentDurations', request, resolve)
    );
    return Status.unwrap(status);
};

const updateGeography = async (path: any, changesInfo?: SegmentChangeInfo): Promise<{ path: any }> => {
    // TODO: Make the geography errors part of the path, when refactoring the class
    delete path.attributes.data.geographyErrors;

    path.attributes.data.routingFailed = false;
    const geographyResults = await pathGeographyUtils.getPathGeography(path);
    if (!geographyResults) {
        // TODO Move emptyGeography to PathGeographyGenerator.ts
        path.emptyGeography();
        path.validate();
        path.refreshStats();
        return { path };
    }
    const { direct, points, segmentResults } = geographyResults;

    // Process the direct path result and update the base distances/times
    if (direct.matchings.length === 0 && direct.tracepoints.some((tp) => tp === null)) {
        // Error getting the direct point, one of the terminal points is not defined
        path.attributes.data.routingFailed = true;
        path.attributes.data.geographyErrors = pathGeographyUtils.getErrorsForDirectPath(points);
        return { path };
    } else {
        path.attributes.data.directRouteBetweenTerminalsTravelTimeSeconds = ceilToPositiveInteger(
            direct.matchings[0].legs[0].duration
        );
        path.attributes.data.directRouteBetweenTerminalsDistanceMeters = ceilToPositiveInteger(
            direct.matchings[0].legs[0].distance
        );
    }

    try {
        const curveSegmentDurations = await getCurveSegmentDurations(path, points, segmentResults);
        generatePathGeographyFromRouting(path, points, segmentResults, changesInfo, curveSegmentDurations);
        dropWaypointsWhenDisallowed(path);
        path.validate();
        path.refreshStats();
        return { path };
    } catch (error) {
        console.log(error);
        path.emptyGeography();
        path.validate();
        path.refreshStats();
        return { path };
    }
};

export default updateGeography;
