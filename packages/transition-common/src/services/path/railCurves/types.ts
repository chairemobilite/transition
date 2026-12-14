/*
 * Copyright Polytechnique Montreal and contributors
 *
 * This file is licensed under the MIT License.
 * License text available at https://opensource.org/licenses/MIT
 */

import type { Feature, Point, Position } from 'geojson';
import type { RailMode } from '../../line/types';

/**
 * Classification of a path segment or vertex based on its curvature impact on speed:
 * - 'curve': radius is tight enough to impose a speed restriction
 * - 'straight': radius is large enough that the train can maintain max running speed
 *   (doesn't mean geometrically straight, just "straight-like" for speed purposes)
 */
export type CurvatureType = 'curve' | 'straight';

/**
 * A section of a path classified by its curvature impact on speed.
 * Consecutive segments share their boundary vertex, so they cover the whole path.
 */
export type CurveSegment = {
    /** Start index in the analyzed coordinates array */
    startIndex: number;
    /** End index (inclusive) in the analyzed coordinates array */
    endIndex: number;
    /** Median radius of the segment vertices, in meters */
    medianRadiusMeters: number;
    /** Minimum radius of the segment vertices (tightest point), in meters */
    minRadiusMeters: number;
    /** Length of the segment, in meters */
    lengthMeters: number;
    /** Classification based on speed impact from curvature */
    type: CurvatureType;
};

/**
 * Response of the `transitPaths.curveAnalysis` socket route.
 */
export type CurveAnalysisResponse = {
    /** Curve and straight-like segments, empty when the path has fewer than 3 coordinates */
    segments: CurveSegment[];
    /**
     * Points at the vertices where the curve radius is not reliable: the points are too far apart
     * for the turn, see `findCoarseVertices`
     */
    unreliableRadiusVertices: Feature<Point>[];
};

/**
 * Request of the `transitPaths.curveSegmentDurations` socket route: the travel time of each segment
 * between two consecutive stops of a rail path, with the speed limits of its curves.
 */
export type CurveSegmentDurationsRequest = {
    /** Coordinates of the path, as [lon, lat] positions */
    coordinates: Position[];
    /** Index in `coordinates` of each stop, in increasing order. The segments are between consecutive stops. */
    stopCoordinateIndices: number[];
    /** Rail mode, selects the speed allowed by a curve radius */
    mode: RailMode;
    /** Running speed of the path, in km/h, the highest speed outside the curves */
    runningSpeedKmH: number;
    /** Acceleration of the vehicle, in m/s² */
    accelerationMps2: number;
    /** Deceleration of the vehicle, in m/s² */
    decelerationMps2: number;
};
