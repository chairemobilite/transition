/*
 * Copyright Polytechnique Montreal and contributors
 *
 * This file is licensed under the MIT License.
 * License text available at https://opensource.org/licenses/MIT
 */
import { distance as turfDistance } from '@turf/turf';

import { kphToMps } from 'chaire-lib-common/lib/utils/PhysicsUtils';
import type { SegmentDuration } from 'transition-common/lib/services/path/PathTypes';
import type { CurveSegmentDurationsRequest } from 'transition-common/lib/services/path/railCurves/types';
import { calculateMaxSpeedFromRadius } from './constants';
import { calculateRadiiAtVertices } from './geometry';

/**
 * Speed at the end of a distance travelled at constant acceleration: v² = v0² + 2ad.
 *
 * @param {number} initialSpeedMps Speed at the start, in m/s
 * @param {number} accelerationMps2 Constant acceleration, in m/s²
 * @param {number} distanceMeters Distance travelled, in meters
 * @returns {number} Speed at the end, in m/s
 */
const speedAfterDistance = (initialSpeedMps: number, accelerationMps2: number, distanceMeters: number): number =>
    Math.sqrt(initialSpeedMps ** 2 + 2 * accelerationMps2 * distanceMeters);

/**
 * Calculates the speed of the vehicle at each vertex: the highest speed that respects the
 * limit of the vertex, that can be reached from the previous vertices with the
 * acceleration (forward pass), and from which the vehicle can still brake to the speed of
 * the next vertices with the deceleration (backward pass).
 *
 * @param {number[]} speedLimitsMps Speed limit at each vertex, in m/s, 0 at a stop
 * @param {number[]} edgeLengthsMeters Length of the edge after each vertex, in meters
 * @param {number} accelerationMps2 Acceleration of the vehicle, in m/s²
 * @param {number} decelerationMps2 Deceleration of the vehicle, in m/s²
 * @returns {number[]} Speed at each vertex, in m/s
 */
const calculateVertexSpeeds = (
    speedLimitsMps: number[],
    edgeLengthsMeters: number[],
    accelerationMps2: number,
    decelerationMps2: number
): number[] => {
    const speedsMps = [...speedLimitsMps];
    for (let i = 1; i < speedsMps.length; i++) {
        speedsMps[i] = Math.min(
            speedsMps[i],
            speedAfterDistance(speedsMps[i - 1], accelerationMps2, edgeLengthsMeters[i - 1])
        );
    }
    for (let i = speedsMps.length - 2; i >= 0; i--) {
        speedsMps[i] = Math.min(
            speedsMps[i],
            speedAfterDistance(speedsMps[i + 1], decelerationMps2, edgeLengthsMeters[i])
        );
    }
    return speedsMps;
};

/**
 * Duration to travel an edge from its start speed to its end speed: the vehicle accelerates up to
 * the speed limit of the edge, or less if the edge is too short, runs at that speed, then brakes.
 *
 * The start and end speeds must come from {@link calculateVertexSpeeds}, so that the vehicle can
 * reach the end speed from the start speed over the edge.
 *
 * @param {Object} edge The edge
 * @param {number} edge.lengthMeters Length of the edge, in meters
 * @param {number} edge.startSpeedMps Speed at the start of the edge, in m/s
 * @param {number} edge.endSpeedMps Speed at the end of the edge, in m/s
 * @param {number} edge.speedLimitMps Speed limit on the edge, in m/s, greater than 0
 * @param {number} accelerationMps2 Acceleration of the vehicle, in m/s²
 * @param {number} decelerationMps2 Deceleration of the vehicle, in m/s²
 * @returns {number} Duration in seconds, 0 for an edge of length 0
 */
const calculateEdgeDurationSeconds = (
    edge: { lengthMeters: number; startSpeedMps: number; endSpeedMps: number; speedLimitMps: number },
    accelerationMps2: number,
    decelerationMps2: number
): number => {
    const { lengthMeters, startSpeedMps, endSpeedMps, speedLimitMps } = edge;
    // Coincident vertices: the vehicle does not move
    if (lengthMeters === 0) {
        return 0;
    }
    // Highest speed reached when accelerating from the start speed then braking to the end
    // speed over the edge: (vp² - v1²) / 2a + (vp² - v2²) / 2b = d, solved for vp
    const peakSpeedMps = Math.min(
        speedLimitMps,
        Math.sqrt(
            (2 * accelerationMps2 * decelerationMps2 * lengthMeters +
                decelerationMps2 * startSpeedMps ** 2 +
                accelerationMps2 * endSpeedMps ** 2) /
                (accelerationMps2 + decelerationMps2)
        )
    );
    const accelerationDistanceMeters = (peakSpeedMps ** 2 - startSpeedMps ** 2) / (2 * accelerationMps2);
    const decelerationDistanceMeters = (peakSpeedMps ** 2 - endSpeedMps ** 2) / (2 * decelerationMps2);
    return (
        (peakSpeedMps - startSpeedMps) / accelerationMps2 +
        (lengthMeters - accelerationDistanceMeters - decelerationDistanceMeters) / peakSpeedMps +
        (peakSpeedMps - endSpeedMps) / decelerationMps2
    );
};

/**
 * Calculates the travel time of each segment between two consecutive stops of a rail path, when
 * the curves limit the speed. The vehicle stops at each stop, accelerates as much as possible up
 * to the running speed and brakes before the curves whose radius limits its speed.
 *
 * The speed limit of a curve applies at its vertices. On the edge between two vertices, the
 * limit is the highest of the two vertex limits: the vehicle keeps its speed inside a curve of
 * constant radius and can start to accelerate on the edge that leaves the curve. The first and
 * last coordinates have no radius: only the running speed limits them.
 *
 * The duration without acceleration and deceleration changes speed instantly: the limit of each
 * vertex applies to the half of each of its two edges. With the highest of the two limits, as
 * above, the first and last edges of a curve would be run at the running speed, and a curve with
 * a single speed-limiting vertex would not slow the vehicle down.
 *
 * Without any curve that limits the speed, the durations are the ones of
 * `durationFromAccelerationDecelerationDistanceAndRunningSpeed` for the length of each segment.
 *
 * @param {CurveSegmentDurationsRequest} request The path coordinates, its stops and the vehicle characteristics
 * @returns {SegmentDuration[]} One duration per pair of consecutive stops:
 * `calculatedSegmentDurationSeconds` with the acceleration and deceleration, and
 * `noDwellTimeDurationSeconds` at the speed limit of each vertex on the half of its edges
 */
export function calculateCurveSegmentDurations(request: CurveSegmentDurationsRequest): SegmentDuration[] {
    const { coordinates, stopCoordinateIndices, mode, accelerationMps2, decelerationMps2 } = request;
    const runningSpeedMps = kphToMps(request.runningSpeedKmH);
    const speedLimitsMps = calculateRadiiAtVertices(coordinates, mode).map((radiusMeters) =>
        radiusMeters === null
            ? runningSpeedMps
            : Math.min(runningSpeedMps, kphToMps(calculateMaxSpeedFromRadius(radiusMeters, mode)))
    );
    const edgeLengthsMeters = coordinates
        .slice(1)
        .map((coordinate, i) => turfDistance(coordinates[i], coordinate, { units: 'meters' }));
    const stopIndices = new Set(stopCoordinateIndices);
    const vertexSpeedsMps = calculateVertexSpeeds(
        speedLimitsMps.map((speedLimitMps, i) => (stopIndices.has(i) ? 0 : speedLimitMps)),
        edgeLengthsMeters,
        accelerationMps2,
        decelerationMps2
    );

    return stopCoordinateIndices.slice(1).map((endIndex, stopIndex) => {
        const duration: SegmentDuration = { calculatedSegmentDurationSeconds: 0, noDwellTimeDurationSeconds: 0 };
        for (let i = stopCoordinateIndices[stopIndex]; i < endIndex; i++) {
            const speedLimitMps = Math.max(speedLimitsMps[i], speedLimitsMps[i + 1]);
            duration.calculatedSegmentDurationSeconds += calculateEdgeDurationSeconds(
                {
                    lengthMeters: edgeLengthsMeters[i],
                    startSpeedMps: vertexSpeedsMps[i],
                    endSpeedMps: vertexSpeedsMps[i + 1],
                    speedLimitMps
                },
                accelerationMps2,
                decelerationMps2
            );
            duration.noDwellTimeDurationSeconds +=
                edgeLengthsMeters[i] / 2 / speedLimitsMps[i] + edgeLengthsMeters[i] / 2 / speedLimitsMps[i + 1];
        }
        return duration;
    });
}
