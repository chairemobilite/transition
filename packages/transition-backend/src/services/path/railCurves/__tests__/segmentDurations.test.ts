/*
 * Copyright Polytechnique Montreal and contributors
 *
 * This file is licensed under the MIT License.
 * License text available at https://opensource.org/licenses/MIT
 */
import type { Position } from 'geojson';
import { length as turfLength, lineString as turfLineString } from '@turf/turf';

import {
    durationFromAccelerationDecelerationDistanceAndRunningSpeed,
    kphToMps
} from 'chaire-lib-common/lib/utils/PhysicsUtils';
import type { RailMode } from 'transition-common/lib/services/line/types';
import { calculateCurveSegmentDurations } from '../segmentDurations';
import { calculateMaxSpeedFromRadius } from '../constants';
import { arcCoordinates, straightCoordinates } from './railCurvesTestUtils';

const center: Position = [-73.6, 45.5];
const accelerationMps2 = 1;
const decelerationMps2 = 1.2;

const lengthMeters = (coordinates: Position[]) => turfLength(turfLineString(coordinates), { units: 'meters' });

/** Durations of a segment on a straight line, as calculated without curves */
const straightDuration = (segmentLengthMeters: number, runningSpeedKmH: number) => ({
    calculatedSegmentDurationSeconds: durationFromAccelerationDecelerationDistanceAndRunningSpeed(
        accelerationMps2,
        decelerationMps2,
        segmentLengthMeters,
        kphToMps(runningSpeedKmH)
    ),
    noDwellTimeDurationSeconds: segmentLengthMeters / kphToMps(runningSpeedKmH)
});

const request = (
    coordinates: Position[],
    stopCoordinateIndices: number[],
    mode: RailMode,
    runningSpeedKmH: number
) => ({ coordinates, stopCoordinateIndices, mode, runningSpeedKmH, accelerationMps2, decelerationMps2 });

describe('calculateCurveSegmentDurations', () => {
    test('returns no duration for a single stop', () => {
        expect(calculateCurveSegmentDurations(request(straightCoordinates(center, 100, 3), [0], 'rail', 90))).toEqual(
            []
        );
    });

    test.each([
        { description: 'a straight line between two stops', stopCoordinateIndices: [0, 10] },
        { description: 'a straight line with an intermediate stop', stopCoordinateIndices: [0, 4, 10] }
    ])('returns the durations without curves for $description', ({ stopCoordinateIndices }) => {
        const coordinates = straightCoordinates(center, 100, 11);

        const durations = calculateCurveSegmentDurations(request(coordinates, stopCoordinateIndices, 'rail', 90));

        expect(durations.length).toEqual(stopCoordinateIndices.length - 1);
        durations.forEach((duration, i) => {
            const expected = straightDuration(
                lengthMeters(coordinates.slice(stopCoordinateIndices[i], stopCoordinateIndices[i + 1] + 1)),
                90
            );
            expect(duration.calculatedSegmentDurationSeconds).toBeCloseTo(expected.calculatedSegmentDurationSeconds, 6);
            expect(duration.noDwellTimeDurationSeconds).toBeCloseTo(expected.noDwellTimeDurationSeconds, 6);
        });
    });

    test('ignores coincident vertices', () => {
        const straight = straightCoordinates(center, 100, 6);
        const coordinates = [straight[0], ...straight.slice(0, 3), straight[2], ...straight.slice(3)];

        const [duration] = calculateCurveSegmentDurations(request(coordinates, [0, coordinates.length - 1], 'rail', 90));

        const expected = straightDuration(lengthMeters(straight), 90);
        expect(duration.calculatedSegmentDurationSeconds).toBeCloseTo(expected.calculatedSegmentDurationSeconds, 6);
        expect(duration.noDwellTimeDurationSeconds).toBeCloseTo(expected.noDwellTimeDurationSeconds, 6);
    });

    test('returns the durations without curves when the radius allows the running speed', () => {
        // A tram allows 2.9 * sqrt(2000) = 130 km/h in this curve, above its running speed
        const coordinates = arcCoordinates(center, 2000, 50, 21);

        const [duration] = calculateCurveSegmentDurations(request(coordinates, [0, 20], 'tram', 50));

        const expected = straightDuration(lengthMeters(coordinates), 50);
        expect(duration.calculatedSegmentDurationSeconds).toBeCloseTo(expected.calculatedSegmentDurationSeconds, 6);
        expect(duration.noDwellTimeDurationSeconds).toBeCloseTo(expected.noDwellTimeDurationSeconds, 6);
    });

    test('slows down without acceleration at a single vertex whose radius limits the speed', () => {
        // 3 points of a circle of 200 m: only the middle vertex has a radius, and it limits the speed
        const coordinates = arcCoordinates(center, 200, 20, 3);
        const curveSpeedMps = kphToMps(calculateMaxSpeedFromRadius(200, 'rail'));

        const [duration] = calculateCurveSegmentDurations(request(coordinates, [0, 2], 'rail', 90));

        const edgesMeters = lengthMeters(coordinates);
        expect(duration.noDwellTimeDurationSeconds).toBeCloseTo(
            edgesMeters / 2 / kphToMps(90) + edgesMeters / 2 / curveSpeedMps,
            1
        );
    });

    test('slows down in a curve whose radius limits the speed', () => {
        const radiusMeters = 200;
        const runningSpeedKmH = 90;
        const coordinates = arcCoordinates(center, radiusMeters, 20, 21);
        const curveSpeedMps = kphToMps(calculateMaxSpeedFromRadius(radiusMeters, 'rail'));

        const [duration] = calculateCurveSegmentDurations(request(coordinates, [0, 20], 'rail', runningSpeedKmH));

        // The stops have no radius: the running speed applies to the half of the first and last edges
        const halfFirstAndLastEdgesMeters =
            (lengthMeters(coordinates.slice(0, 2)) + lengthMeters(coordinates.slice(19))) / 2;
        const curveEdgesMeters = lengthMeters(coordinates.slice(1, 20));
        expect(duration.noDwellTimeDurationSeconds).toBeCloseTo(
            halfFirstAndLastEdgesMeters / kphToMps(runningSpeedKmH) +
                (curveEdgesMeters + halfFirstAndLastEdgesMeters) / curveSpeedMps,
            1
        );
        const withoutCurves = straightDuration(lengthMeters(coordinates), runningSpeedKmH);
        expect(duration.calculatedSegmentDurationSeconds).toBeGreaterThan(
            withoutCurves.calculatedSegmentDurationSeconds
        );
        // The curve speed is reached and held in the curve: at least the time to run the curve edges at that speed
        expect(duration.calculatedSegmentDurationSeconds).toBeGreaterThan(curveEdgesMeters / curveSpeedMps);
    });
});
