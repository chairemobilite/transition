/*
 * Copyright 2022, Polytechnique Montreal and contributors
 *
 * This file is licensed under the MIT License.
 * License text available at https://opensource.org/licenses/MIT
 */
import { v4 as uuidV4 } from 'uuid';
import _cloneDeep from 'lodash/cloneDeep';
import _omit from 'lodash/omit';

import * as Status from 'chaire-lib-common/lib/utils/Status';
import EventManagerMock from 'chaire-lib-common/lib/test/services/events/EventManagerMock';
import Schedule, * as ScheduleTypes from '../Schedule';
import { getScheduleAttributes } from './ScheduleData';
import { addTimeVariantFor, getPathObject } from '../../path/__tests__/PathData';
import CollectionManager from 'chaire-lib-common/lib/utils/objects/CollectionManager';
import LineCollection from '../../line/LineCollection';
import PathCollection from '../../path/PathCollection';
import Line from '../../line/Line';
import { minutesToSeconds, timeStrToSecondsSinceMidnight } from 'chaire-lib-common/lib/utils/DateTimeUtils';
import { PeriodSegmentData } from '../../path/Path';

const eventManager = EventManagerMock.eventManagerMock;

const lineId = uuidV4();
const serviceId = uuidV4();
const pathId = uuidV4();

const scheduleAttributes = getScheduleAttributes({ lineId, serviceId, pathId });

beforeEach(() => {
    EventManagerMock.mockClear();
});

test('Test constructor', function() {
    const schedule1 = new Schedule(scheduleAttributes, true);
    expect(schedule1.attributes).toEqual(scheduleAttributes);
    expect(schedule1.isNew()).toBe(true);

    const schedule2 = new Schedule(scheduleAttributes, false);
    expect(schedule2.isNew()).toBe(false);

    // Test the default attributes preparation
    const scheduleAttributesCopy = _omit(scheduleAttributes, ['periods', 'allow_seconds_based_schedules']);
    const expected = { ..._cloneDeep(scheduleAttributesCopy), periods: [], allow_seconds_based_schedules: false };
    const schedule3 = new Schedule(scheduleAttributesCopy, true);
    expect(schedule3.attributes).toEqual(expected);
    expect(schedule3.isNew()).toBe(true);
});

test('should validate', function() {
    let schedule = new Schedule(scheduleAttributes, true);
    expect(schedule.validate()).toBe(true);

    const scheduleAttributesCopy = _cloneDeep(scheduleAttributes);
    schedule = new Schedule(scheduleAttributesCopy, true);

    // Test no service
    schedule.set('service_id', undefined);
    expect(schedule.validate()).toBe(false);
    schedule.set('service_id', scheduleAttributes.service_id);
    expect(schedule.validate()).toBe(true);

    // Test no period group shortname
    delete schedule.attributes.periods_group_shortname;
    expect(schedule.validate()).toBe(false);
    schedule.set('periods_group_shortname', scheduleAttributes.periods_group_shortname);
    expect(schedule.validate()).toBe(true);

    // Test period with both interval and unit count
    schedule.attributes.periods[0].number_of_units = 4;
    expect(schedule.validate()).toBe(false);
    delete schedule.attributes.periods[0].interval_seconds;
    expect(schedule.validate()).toBe(true);
});

test('Save schedule', async () => {
    const schedule = new Schedule(scheduleAttributes, true);
    schedule.startEditing();
    await schedule.save(eventManager);
    expect(eventManager.emit).toHaveBeenCalledTimes(1);
    expect(eventManager.emit).toHaveBeenCalledWith('transitSchedule.create', schedule.attributes, expect.anything());

    // Update
    schedule.set('mode', 'train');
    await schedule.save(eventManager);
    expect(eventManager.emit).toHaveBeenCalledTimes(2);
    expect(eventManager.emit).toHaveBeenCalledWith('transitSchedule.update', schedule.getId(), schedule.attributes, expect.anything());
});

test('Delete schedule', async () => {
    EventManagerMock.emitResponseReturnOnce(Status.createOk({ id: scheduleAttributes.id }));
    const schedule = new Schedule(scheduleAttributes, true);
    await schedule.delete(eventManager);
    expect(eventManager.emit).toHaveBeenCalledTimes(1);
    expect(eventManager.emit).toHaveBeenCalledWith('transitSchedule.delete', schedule.getId(), undefined, expect.anything());
    expect(schedule.isDeleted()).toBe(true);
});

describe('getAssociatedPathIds', () => {

    test('No periods', () => {
        const testAttributes = _cloneDeep(scheduleAttributes);
        testAttributes.periods = [];
        const schedule = new Schedule(testAttributes, true);
        expect(schedule.getAssociatedPathIds()).toEqual([]);
    });

    test('Periods with no trips but with configured paths', () => {
        // A period that has outbound_path_id/inbound_path_id set is associated
        // with those paths even if no trips have been generated yet.
        const testAttributes = _cloneDeep(scheduleAttributes);
        testAttributes.periods.forEach(period => {
            period.trips = [];
        })
        const schedule = new Schedule(testAttributes, true);
        expect(schedule.getAssociatedPathIds()).toEqual([pathId]);
    });

    test('Periods with no trips and no configured paths', () => {
        const testAttributes = _cloneDeep(scheduleAttributes);
        testAttributes.periods.forEach(period => {
            period.trips = [];
            period.outbound_path_id = undefined;
            period.inbound_path_id = undefined;
        })
        const schedule = new Schedule(testAttributes, true);
        expect(schedule.getAssociatedPathIds()).toEqual([]);
    });

    test('Multiple trips with single paths', () => {
        const schedule = new Schedule(scheduleAttributes, true);
        expect(schedule.getAssociatedPathIds()).toEqual([pathId]);
    });

    test('Multiple trips with multiple paths', () => {
        const otherPathId = uuidV4();
        const testAttributes = _cloneDeep(scheduleAttributes);
        // Change the first trip of each period to the other path id
        testAttributes.periods.forEach(period => {
            if (period.trips.length > 0) {
                period.trips[0].path_id = otherPathId;
            }
        })
        const schedule = new Schedule(testAttributes, true);
        const pathIds = schedule.getAssociatedPathIds()
        expect(pathIds).toContain(otherPathId);
        expect(pathIds).toContain(pathId);
    });

});

describe('updateForAllPeriods', () => {
    // Prepare collection manager and path objects
    const collectionManager = new CollectionManager(null);
    const pathCollection = new PathCollection([], {});
    const path = getPathObject({ lineId, pathCollection }, 'smallReal');

    const lineCollection = new LineCollection([new Line({ id: lineId, path_ids: [pathId] }, false)], {});
    collectionManager.add('lines', lineCollection);
    collectionManager.add('paths', pathCollection);
    const scheduleAttributesForUpdate = getScheduleAttributes({ lineId, serviceId, pathId: path.getId() });

    test('No periods', () => {
        const testAttributes = _cloneDeep(scheduleAttributesForUpdate);
        testAttributes.periods = [];
        const schedule = new Schedule(testAttributes, true, collectionManager);
        schedule.updateForAllPeriods();
        expect(schedule.attributes.periods).toEqual([]);
    });

    test('Periods with originally no trips', () => {
        const testAttributes = _cloneDeep(scheduleAttributesForUpdate);
        // Easier for calculated expected trip count to have second based schedule, this tests period update, not actual trip generation
        testAttributes.allow_seconds_based_schedules = true;
        testAttributes.periods.forEach(period => {
            period.trips = [];
            // The number of units of the test schedule is too high
            if (period.number_of_units) {
                period.number_of_units = 2;
            }
        });
        const schedule = new Schedule(testAttributes, true, collectionManager);
        schedule.updateForAllPeriods();
        expect(schedule.attributes.periods.length).toEqual(scheduleAttributesForUpdate.periods.length);
        for (let i = 0; i < schedule.attributes.periods.length; i++) {
            const period = schedule.attributes.periods[i];
            const periodStart = period.custom_start_at_str ? timeStrToSecondsSinceMidnight(period.custom_start_at_str) as number : period.start_at_hour * 60 * 60;
            const periodEnd = period.custom_end_at_str ? timeStrToSecondsSinceMidnight(period.custom_end_at_str) as number : period.end_at_hour * 60 * 60;

            if (period.interval_seconds) {
                expect(period.trips.length).toEqual(Math.ceil((periodEnd - periodStart) / period.interval_seconds));
            } else if (period.number_of_units) {
                expect(period.trips.length).toEqual(Math.ceil((periodEnd - periodStart) / (path?.attributes.data?.operatingTimeWithLayoverTimeSeconds as number)) * period.number_of_units);
            }

        }
    });

    test('Periods with individual trips, no outbound/inbound/frequencies/units', () => {
        // Reset paths, intervals and units
        const testAttributes = _cloneDeep(scheduleAttributesForUpdate);
        testAttributes.periods.forEach(period => {
            (period as any).outbound_path_id = null;
            (period as any).inbound_path_id = null;
            period.interval_seconds = undefined;
            period.number_of_units = undefined;
        });
        const schedule = new Schedule(testAttributes, true, collectionManager);

        // Update schedules, there should be no change
        schedule.updateForAllPeriods();
        expect(schedule.attributes.periods.length).toEqual(scheduleAttributesForUpdate.periods.length);
        for (let i = 0; i < schedule.attributes.periods.length; i++) {
            expect(schedule.attributes.periods[i].trips).toEqual(scheduleAttributesForUpdate.periods[i].trips);
        }
    });

    test('Update a frequency based schedule', () => {
        // Set the interval to be a factor of the index
        const testAttributes = _cloneDeep(scheduleAttributesForUpdate);
        testAttributes.periods.forEach((period, idx) => {
            period.interval_seconds = 10 * 60 * (idx + 1);
            period.number_of_units = undefined;
        });
        const schedule = new Schedule(testAttributes, true, collectionManager);

        // Update schedules, trips should be at a certain frequency
        schedule.updateForAllPeriods();
        expect(schedule.attributes.periods.length).toEqual(scheduleAttributesForUpdate.periods.length);
        for (let i = 0; i < schedule.attributes.periods.length; i++) {
            const period = schedule.attributes.periods[i];
            const interval = 10 * 60 * (i + 1);
            const periodStart = period.custom_start_at_str ? timeStrToSecondsSinceMidnight(period.custom_start_at_str) as number : period.start_at_hour * 60 * 60;
            const periodEnd = period.custom_end_at_str ? timeStrToSecondsSinceMidnight(period.custom_end_at_str) as number : period.end_at_hour * 60 * 60;
            expect(period.trips.length).toEqual(Math.ceil((periodEnd - periodStart)/ interval));
        }
    });

    describe('return value (flag for the user)', () => {
        test('returns false when the schedule has no period at all', () => {
            const testAttributes = _cloneDeep(scheduleAttributesForUpdate);
            testAttributes.periods = [];
            const schedule = new Schedule(testAttributes, true, collectionManager);
            expect(schedule.updateForAllPeriods()).toBe(false);
        });

        test('returns false when no period is configured (all interval/units blank)', () => {
            // Every period has neither interval nor number_of_units set: nothing
            // will ever be generated for this schedule, the user should be flagged.
            const testAttributes = _cloneDeep(scheduleAttributesForUpdate);
            testAttributes.periods.forEach(period => {
                period.interval_seconds = undefined;
                period.inbound_interval_seconds = undefined;
                period.number_of_units = undefined;
                period.trips = [];
            });
            const schedule = new Schedule(testAttributes, true, collectionManager);
            expect(schedule.updateForAllPeriods()).toBe(false);
        });

        test('returns true when at least one configured period generates trips', () => {
            const testAttributes = _cloneDeep(scheduleAttributesForUpdate);
            testAttributes.periods.forEach(period => {
                period.interval_seconds = 30 * 60;
                period.number_of_units = undefined;
                period.trips = [];
            });
            const schedule = new Schedule(testAttributes, true, collectionManager);
            expect(schedule.updateForAllPeriods()).toBe(true);
        });

        test('returns true when configured periods succeed and unconfigured ones are skipped', () => {
            // Mix: first period is configured and should produce trips, the rest
            // are intentionally empty (no config and no existing trips) and must
            // be skipped silently.
            const testAttributes = _cloneDeep(scheduleAttributesForUpdate);
            testAttributes.periods.forEach((period, idx) => {
                if (idx === 0) {
                    period.interval_seconds = 30 * 60;
                    period.number_of_units = undefined;
                    period.trips = [];
                } else {
                    period.interval_seconds = undefined;
                    period.inbound_interval_seconds = undefined;
                    period.number_of_units = undefined;
                    period.trips = [];
                }
            });
            const schedule = new Schedule(testAttributes, true, collectionManager);
            expect(schedule.updateForAllPeriods()).toBe(true);
        });

        test('returns false when a configured period fails to generate (missing outbound path)', () => {
            const testAttributes = _cloneDeep(scheduleAttributesForUpdate);
            testAttributes.periods.forEach(period => {
                period.interval_seconds = 30 * 60;
                period.number_of_units = undefined;
                (period as any).outbound_path_id = undefined;
                period.trips = [];
            });
            const schedule = new Schedule(testAttributes, true, collectionManager);
            expect(schedule.updateForAllPeriods()).toBe(false);
        });

        test('returns false when every period generation succeeds but produces zero trips overall', () => {
            // Stub generateForPeriodFunction so every period returns Status.OK
            // with an empty trip list. This simulates the case where generation
            // does not error out but still produces no trips at all.
            const testAttributes = _cloneDeep(scheduleAttributesForUpdate);
            testAttributes.periods.forEach(period => {
                period.interval_seconds = 30 * 60;
                period.number_of_units = undefined;
                period.trips = [];
            });
            const schedule = new Schedule(testAttributes, true, collectionManager);
            const generateSpy = jest
                .spyOn(schedule as any, 'generateForPeriodFunction')
                .mockImplementation(() => Status.createOk([]));
            try {
                expect(schedule.updateForAllPeriods()).toBe(false);
                expect(generateSpy).toHaveBeenCalled();
                schedule.attributes.periods.forEach(period => {
                    expect(period.trips?.length ?? 0).toBe(0);
                });
            } finally {
                generateSpy.mockRestore();
            }
        });

        test('returns false when an unconfigured period still has existing trips that fail to regenerate', () => {
            // Period had trips before but lost its interval/units configuration:
            // we must try to regenerate it (because trips existed) and fail since
            // it is no longer configured, so the schedule should be flagged.
            const testAttributes = _cloneDeep(scheduleAttributesForUpdate);
            testAttributes.periods.forEach((period, idx) => {
                if (idx === 0) {
                    period.interval_seconds = undefined;
                    period.inbound_interval_seconds = undefined;
                    period.number_of_units = undefined;
                    // keep existing trips so periodHadTrips is true
                } else {
                    period.interval_seconds = undefined;
                    period.inbound_interval_seconds = undefined;
                    period.number_of_units = undefined;
                    period.trips = [];
                }
            });
            const schedule = new Schedule(testAttributes, true, collectionManager);
            expect(schedule.updateForAllPeriods()).toBe(false);
        });
    });
});

describe('schedule generation for period', () => {

    // Prepare collection manager and path objects
    const collectionManager = new CollectionManager(null);
    const pathCollection = new PathCollection([], {});

    // Use same path for outbound and inbound, geography is not important for schedules
    const path = getPathObject({ lineId, pathCollection }, 'smallReal');
    const returnPath = getPathObject({ lineId, pathCollection }, 'smallReal');
    returnPath.attributes.direction = 'inbound';

    // Create another path with a travel time multiplier of 5 (base path takes 6 minutes, this path takes 30 minutes)
    const outboundPathWithTravelTimeMultiplier5 = getPathObject({ lineId, pathCollection, travelTimeMultiplier: 5 }, 'smallReal');
    const inboundPathWithTravelTimeMultiplier5 = getPathObject({ lineId, pathCollection, travelTimeMultiplier: 5 }, 'smallReal');
    inboundPathWithTravelTimeMultiplier5.attributes.direction = 'inbound';

    // Prepare line and path collections
    const lineCollection = new LineCollection([new Line({ id: lineId, path_ids: [path.getId(), returnPath.getId()] }, false)], {});
    collectionManager.add('lines', lineCollection);
    collectionManager.add('paths', pathCollection);

    // Prepare default schedule attributes, tests can clone this for valid default values, with symetric 30 minutes interval schedules
    const scheduleAttributesForGeneration = getScheduleAttributes({ lineId, serviceId, pathId: path.getId() });
    // Default period data is from 10 to 12 symetrical every 30 minutes
    const defaultTestPeriodData: ScheduleTypes.SchedulePeriod[] = [{
        // Period with start and end hours and multiple trips
        id: uuidV4(),
        schedule_id: scheduleAttributesForGeneration.integer_id,
        inbound_path_id: returnPath.getId(),
        outbound_path_id: path.getId(),
        period_shortname: 'testPeriod',
        start_at_hour: 10,
        end_at_hour: 12,
        interval_seconds: 30 * 60, // 30 minutes interval for round starts
        data: {},
        trips: []
    }];
    scheduleAttributesForGeneration.calculation_mode = ScheduleTypes.ScheduleCalculationMode.BASIC;
    scheduleAttributesForGeneration.periods = defaultTestPeriodData;

    // In symetric strategy, with the default period data, there should be 8 trips, 4 in each directions (2 hours period, with 30 mintues between trips)
    const defaultSymetricTripCount = 8;

    // Calculate the arrival and departure offset, with first departure at time 0 and last arrival is the arrival time. This function assumes correct segment data
    const calculateArrivalDepartureTimes = (segmentData: PeriodSegmentData) => {
        const departureOffsets: (number | null)[] = [0];
        const arrivalOffsets: (number | null)[] = [null];
        for (let i = 0; i < segmentData.segments.length; i++) {
            arrivalOffsets.push((departureOffsets[i] || 0) + segmentData.segments[i].travelTimeSeconds);
            departureOffsets.push((arrivalOffsets[i + 1] || 0) + segmentData.dwellTimeSeconds[i + 1]);
        }
        // Last departure offset is set to null
        departureOffsets[departureOffsets.length - 1] = null;
        return { arrivalOffsets, departureOffsets };
    }

    test.each([
        {
            description: 'unexisting period',
            setup: (scheduleAttributes: ScheduleTypes.ScheduleAttributes) => {
                // Change period name so the desired period does not exist
                scheduleAttributes.periods[0].period_shortname = 'changedName';
            }
        }, {
            description: 'missing generation information',
            setup: (scheduleAttributes: ScheduleTypes.ScheduleAttributes) => {
                delete scheduleAttributes.periods[0].interval_seconds;
                delete scheduleAttributes.periods[0].inbound_interval_seconds;
                delete scheduleAttributes.periods[0].number_of_units;
            }
        }, {
            description: 'missing outbound path id',
            setup: (scheduleAttributes: ScheduleTypes.ScheduleAttributes) => {
                delete scheduleAttributes.periods[0].outbound_path_id;
            }
        }
    ])('$description: expect empty trips', ({ setup }) => {
        const testAttributes = _cloneDeep(scheduleAttributesForGeneration);
        // Change the test attributes to match desired test case
        setup(testAttributes);

        // Create schedule, then request to generate trips for test period
        const schedule = new Schedule(testAttributes, true, collectionManager);
        const { trips } = schedule.generateForPeriod(defaultTestPeriodData[0].period_shortname as string);
        expect(trips).toEqual([]);
    });

    test('missing collections', () => {
        const testAttributes = _cloneDeep(scheduleAttributesForGeneration);

        // Create schedule, passing a new empty collection manager
        const schedule = new Schedule(testAttributes, true, new CollectionManager(null));
        const { trips } = schedule.generateForPeriod(defaultTestPeriodData[0].period_shortname as string);
        expect(trips).toEqual([]);
    });

    test.each([
        'unknown mode',
        undefined,
        null,
    ])('should default to symetric strategy for calculation mode "%s"', (calculationMode) => {
        const testAttributes = _cloneDeep(scheduleAttributesForGeneration);
        testAttributes.calculation_mode = calculationMode as unknown as ScheduleTypes.ScheduleCalculationMode;

        // Create the schedule an generate the trips
        const schedule = new Schedule(testAttributes, true, collectionManager);
        const { trips } = schedule.generateForPeriod(defaultTestPeriodData[0].period_shortname as string);
        // Here we test only the trip count for default (symetric) strategy. Actual data will be tested in specific tests for the strategy
        expect(trips).toHaveLength(defaultSymetricTripCount);
    });

    test.each([
        {
            description: 'end time is excluded, with base boundaries',
            setup: (scheduleAttributes: ScheduleTypes.ScheduleAttributes) => {
                scheduleAttributes.calculation_mode = 'unknown_mode' as any;
            },
            expectedOutboundTripStart: [0, 30, 60, 90].map((minuteOffset) => 10 * 60 * 60 + minuteOffset * 60)
        }, {
            description: 'custom start time',
            setup: (scheduleAttributes: ScheduleTypes.ScheduleAttributes) => {
                scheduleAttributes.periods[0].custom_start_at_str = '9:45';
            },
            // Trips start at 9:45, every 30 minutes until 11:45
            expectedOutboundTripStart: [0, 30, 60, 90, 120].map((minuteOffset) => 9 * 60 * 60 + (minuteOffset + 45) * 60)
        }, {
            description: 'custom start and end times',
            setup: (scheduleAttributes: ScheduleTypes.ScheduleAttributes) => {
                scheduleAttributes.periods[0].custom_start_at_str = '9:45';
                scheduleAttributes.periods[0].custom_end_at_str = '12:20';
            },
            // Trips start at 9:45, every 30 minutes until 11:45
            expectedOutboundTripStart: [0, 30, 60, 90, 120, 150].map((minuteOffset) => 9 * 60 * 60 + (minuteOffset + 45) * 60)
        }, {
            description: 'custom end time excluded',
            setup: (scheduleAttributes: ScheduleTypes.ScheduleAttributes) => {
                scheduleAttributes.periods[0].custom_start_at_str = '9:45';
                // 12:15 trip should be excluded
                scheduleAttributes.periods[0].custom_end_at_str = '12:15';
            },
            // Trips start at 9:45, every 30 minutes until 11:45
            expectedOutboundTripStart: [0, 30, 60, 90, 120].map((minuteOffset) => 9 * 60 * 60 + (minuteOffset + 45) * 60)
        }, {
            description: 'very short period',
            setup: (scheduleAttributes: ScheduleTypes.ScheduleAttributes) => {
                scheduleAttributes.periods[0].custom_start_at_str = '9:45';
                // 1 minutes period
                scheduleAttributes.periods[0].custom_end_at_str = '9:46';
            },
            // There should be only the single departure for the trip
            expectedOutboundTripStart: [0].map((minuteOffset) => 9 * 60 * 60 + (minuteOffset + 45) * 60)
        }, {
            description: '0-length period, no trips',
            setup: (scheduleAttributes: ScheduleTypes.ScheduleAttributes) => {
                scheduleAttributes.periods[0].custom_start_at_str = '9:45';
                // End is same as start
                scheduleAttributes.periods[0].custom_end_at_str = '9:45';
            },
            // No trips
            expectedOutboundTripStart: []
        }, {
            description: 'negative length period',
            setup: (scheduleAttributes: ScheduleTypes.ScheduleAttributes) => {
                scheduleAttributes.periods[0].custom_start_at_str = '9:45';
                // End before the start
                scheduleAttributes.periods[0].custom_end_at_str = '9:00';
            },
            // No trips
            expectedOutboundTripStart: []
        }
    ])('period boundaries: $description', ({ setup, expectedOutboundTripStart }) => {
        const testAttributes = _cloneDeep(scheduleAttributesForGeneration);
        // Change the test attributes to match desired test case
        setup(testAttributes);

        // Create schedule, passing a new empty collection manager
        const schedule = new Schedule(testAttributes, true, collectionManager);
        const { trips } = schedule.generateForPeriod(defaultTestPeriodData[0].period_shortname as string);

        // Find outbound trips, inbounds specific data will be tested in the strategy specific tests
        const outboundTrips = trips.filter((trip) => trip.path_id === defaultTestPeriodData[0].outbound_path_id);
        expect(outboundTrips.map((trip) => trip.departure_time_seconds)).toEqual(expectedOutboundTripStart);
    });

    describe('Symmetric schedule strategy', () => {

        const inboundFirstDeparture = 10 * 60 * 60 + path.attributes.data.operatingTimeWithLayoverTimeSeconds!;

        test.each([
            {
                description: 'frequency-based, both directions',
                setup: (scheduleAttributes: ScheduleTypes.ScheduleAttributes) => {
                    scheduleAttributes.periods[0].interval_seconds = 30 * 60;
                    // Set inbound interval to make sure it is not considered
                    scheduleAttributes.periods[0].inbound_interval_seconds = 20 * 60;
                    delete scheduleAttributes.periods[0].number_of_units;
                },
                expectedOutboundTripStart: [0, 30, 60, 90].map((minuteOffset) => 10 * 60 * 60 + minuteOffset * 60),
                // Offset inbound departure by the time of the first departure
                expectedInboundTripStart: [0, 30, 60, 90].map((minuteOffset) => inboundFirstDeparture + minuteOffset * 60),
                // Divide the cycle time by the time between outbound departure trip to get the unit count
                expectedUnitCount: (path.attributes.data.operatingTimeWithLayoverTimeSeconds! * 2) / (30 * 60)
            }, {
                description: 'frequency-based, outbound path is much longer than inbound and longer than interval',
                setup: (scheduleAttributes: ScheduleTypes.ScheduleAttributes) => {
                    // Set the outbound path to the one with travel time multiplied by 5, with 20 minutes interval
                    scheduleAttributes.periods[0].outbound_path_id = outboundPathWithTravelTimeMultiplier5.getId();
                    scheduleAttributes.periods[0].interval_seconds = 20 * 60;
                    delete scheduleAttributes.periods[0].number_of_units;
                },
                outboundPathData: outboundPathWithTravelTimeMultiplier5.attributes.data,
                expectedOutboundTripStart: [0, 20, 40, 60, 80, 100].map((minuteOffset) => 10 * 60 * 60 + minuteOffset * 60),
                // Offset inbound departure by the time of the first departure
                // FIXME This would be a test case for issue https://github.com/chairemobilite/transition/issues/854. The expected departure times would be half the interval for the first departure, then the interval, but it is currently not the case
                // FIXME Expected values: [0, 20, 40, 60, 80, 100].map((minuteOffset) => 10 * 60 * 60 +10 * 60 + minuteOffset * 60)
                // FIXME These values are the current values, with the bug
                expectedInboundTripStart: [36600, 37740, 38940, 40140, 41340, 42540],
                // Divide the cycle time by the time between outbound departure trip to get the unit count
                expectedUnitCount: (outboundPathWithTravelTimeMultiplier5.attributes.data.operatingTimeWithLayoverTimeSeconds! + returnPath.attributes.data.operatingTimeWithLayoverTimeSeconds!) / (20 * 60)
            }, {
                description: 'frequency-based, inbound path is much longer than outbound and longer than interval',
                setup: (scheduleAttributes: ScheduleTypes.ScheduleAttributes) => {
                    // Set the inbound path to the one with travel time multiplied by 5, with 20 minutes interval
                    scheduleAttributes.periods[0].inbound_path_id = inboundPathWithTravelTimeMultiplier5.getId();
                    scheduleAttributes.periods[0].interval_seconds = 20 * 60;
                    delete scheduleAttributes.periods[0].number_of_units;
                },
                inboundPathData: inboundPathWithTravelTimeMultiplier5.attributes.data,
                expectedOutboundTripStart: [0, 20, 40, 60, 80, 100].map((minuteOffset) => 10 * 60 * 60 + minuteOffset * 60),
                // Offset inbound departure by the time of the first departure
                expectedInboundTripStart: [0, 20, 40, 60, 80, 100].map((minuteOffset) => inboundFirstDeparture + minuteOffset * 60),
                // Divide the cycle time by the time between outbound departure trip to get the unit count
                expectedUnitCount: (path.attributes.data.operatingTimeWithLayoverTimeSeconds! + inboundPathWithTravelTimeMultiplier5.attributes.data.operatingTimeWithLayoverTimeSeconds!) / (20 * 60)
            }, {
                description: 'frequency-based, one direction (no inbound path)',
                setup: (scheduleAttributes: ScheduleTypes.ScheduleAttributes) => {
                    scheduleAttributes.periods[0].interval_seconds = 30 * 60;
                    delete scheduleAttributes.periods[0].number_of_units;
                    delete scheduleAttributes.periods[0].inbound_path_id;
                },
                expectedOutboundTripStart: [0, 30, 60, 90].map((minuteOffset) => 10 * 60 * 60 + minuteOffset * 60),
                expectedInboundTripStart: [],
                // Divide the one-way operating time by the time between outbound departure trip to get the unit count
                expectedUnitCount: path.attributes.data.operatingTimeWithLayoverTimeSeconds! / (30 * 60)
            }, {
                description: 'frequency-based, with time variants',
                setup: (scheduleAttributes: ScheduleTypes.ScheduleAttributes) => {
                    // Create a new service for this schedule
                    const newServiceId = uuidV4();
                    scheduleAttributes.service_id = newServiceId;
                    // Add a time variant to `path` and `returnPath`, equivalent to the travel time multiplier 5
                    addTimeVariantFor(path, {
                        serviceId: newServiceId,
                        periodData: [{
                            periodShortname: scheduleAttributes.periods[0].period_shortname!,
                            travelTimeMultiplier: 5
                        }]
                    });
                    addTimeVariantFor(returnPath, {
                        serviceId: newServiceId,
                        periodData: [{
                            periodShortname: scheduleAttributes.periods[0].period_shortname!,
                            travelTimeMultiplier: 5
                        }]
                    });
                    scheduleAttributes.periods[0].interval_seconds = 30 * 60;
                    delete scheduleAttributes.periods[0].number_of_units;
                },
                // The time variant is equivalent to outboundPathWithTravelTimeMultiplier5
                outboundPathData: outboundPathWithTravelTimeMultiplier5.attributes.data,
                inboundPathData: inboundPathWithTravelTimeMultiplier5.attributes.data,
                expectedOutboundTripStart: [0, 30, 60, 90].map((minuteOffset) => 10 * 60 * 60 + minuteOffset * 60),
                // Offset inbound departure by the time of the first departure
                // FIXME This would be a test case for issue https://github.com/chairemobilite/transition/issues/854. The expected departure times would be half the interval for the first departure, then the interval, but it is currently not the case
                // FIXME Expected values: [0, 30, 60, 90].map((minuteOffset) => 10 * 60 * 60 + 15 * 60 + minuteOffset * 60)
                // FIXME These values are the current values, with the bug
                expectedInboundTripStart: [36000, 37740, 39540, 41340, 43140],
                // Divide the cycle time by the time between outbound departure trip to get the unit count
                expectedUnitCount: (outboundPathWithTravelTimeMultiplier5.attributes.data.operatingTimeWithLayoverTimeSeconds! * 2) / (30 * 60)
            }, {
                description: 'both interval and units set, use interval',
                setup: (scheduleAttributes: ScheduleTypes.ScheduleAttributes) => {
                    scheduleAttributes.periods[0].interval_seconds = 30 * 60;
                    scheduleAttributes.periods[0].number_of_units = 2;
                },
                expectedOutboundTripStart: [0, 30, 60, 90].map((minuteOffset) => 10 * 60 * 60 + minuteOffset * 60),
                // Offset inbound departure by the time of the first departure
                expectedInboundTripStart: [0, 30, 60, 90].map((minuteOffset) => inboundFirstDeparture + minuteOffset * 60),
                // Divide the cycle time by the time between outbound departure trip to get the unit count
                expectedUnitCount: (path.attributes.data.operatingTimeWithLayoverTimeSeconds! + returnPath.attributes.data.operatingTimeWithLayoverTimeSeconds!) / (30 * 60)
            }, {
                description: 'unit-based, both directions',
                setup: (scheduleAttributes: ScheduleTypes.ScheduleAttributes) => {
                    delete scheduleAttributes.periods[0].interval_seconds;
                    scheduleAttributes.periods[0].number_of_units = 2;
                },
                // Paths are symetric, so the operatingTimeWithLayoverTimeSeconds would be the offset between trips
                expectedOutboundTripStart: Array(Math.ceil((119 * 60) / path.attributes.data.operatingTimeWithLayoverTimeSeconds!)).fill(0).map((_, index) => 10 * 60 * 60 + index * path.attributes.data.operatingTimeWithLayoverTimeSeconds!),
                // There are 2 complete units and the trips are symetric, one units starts the period for the inbound path
                expectedInboundTripStart: Array(Math.ceil((119 * 60) / path.attributes.data.operatingTimeWithLayoverTimeSeconds!)).fill(0).map((_, index) => 10 * 60 * 60 + index * path.attributes.data.operatingTimeWithLayoverTimeSeconds!),
                // Divide the cycle time by the number of units to get interval
                expectedInterval: (path.attributes.data.operatingTimeWithLayoverTimeSeconds! + returnPath.attributes.data.operatingTimeWithLayoverTimeSeconds!) / 2
            }, {
                description: 'unit-based, one direction (no inbound path)',
                setup: (scheduleAttributes: ScheduleTypes.ScheduleAttributes) => {
                    delete scheduleAttributes.periods[0].interval_seconds;
                    delete scheduleAttributes.periods[0].inbound_path_id;
                    scheduleAttributes.periods[0].number_of_units = 2;
                },
                // Paths between trips is the outbound time divided by the unit count, rounded to the minute
                expectedOutboundTripStart: Array(
                    Math.ceil((119 * 60) /
                        (
                            Math.ceil(path.attributes.data.operatingTimeWithLayoverTimeSeconds! / 2 / 60)
                            * 60
                        )
                    )).fill(0).map((_, index) => 10 * 60 * 60 + index * (
                            Math.ceil(path.attributes.data.operatingTimeWithLayoverTimeSeconds! / 2 / 60)
                            * 60
                        )),
                // No inbound trips
                expectedInboundTripStart: [],
                // Divide the cycle time by the number of units, rounding at latest minute for
                expectedInterval: Math.ceil(path.attributes.data.operatingTimeWithLayoverTimeSeconds! / 2 / 60) * 60
            }, {
                description: 'unit-based, one direction (no inbound path), with seconds allowed (no minute rounding)',
                setup: (scheduleAttributes: ScheduleTypes.ScheduleAttributes) => {
                    delete scheduleAttributes.periods[0].interval_seconds;
                    delete scheduleAttributes.periods[0].inbound_path_id;
                    scheduleAttributes.periods[0].number_of_units = 2;
                    scheduleAttributes.allow_seconds_based_schedules = true;
                },
                // Paths between trips is the outbound time divided by the unit count, rounded to the minute
                expectedOutboundTripStart: Array(
                    Math.ceil((119 * 60) / (path.attributes.data.operatingTimeWithLayoverTimeSeconds! / 2))
                ).fill(0).map((_, index) => 10 * 60 * 60 + index * path.attributes.data.operatingTimeWithLayoverTimeSeconds! / 2),
                // No inbound trips
                expectedInboundTripStart: [],
                // Divide the cycle time by the number of units, rounding at latest minute for
                expectedInterval: path.attributes.data.operatingTimeWithLayoverTimeSeconds! / 2
            }
        ])('$description', ({ setup, expectedOutboundTripStart, expectedInboundTripStart, expectedUnitCount, expectedInterval, inboundPathData = returnPath.attributes.data, outboundPathData = path.attributes.data }) => {
            const testAttributes = _cloneDeep(scheduleAttributesForGeneration);
            // Change the test attributes to match desired test case
            setup(testAttributes);
            testAttributes.calculation_mode = ScheduleTypes.ScheduleCalculationMode.BASIC

            // Create schedule, then request to generate trips for test period
            const schedule = new Schedule(testAttributes, true, collectionManager);
            const { trips } = schedule.generateForPeriod(defaultTestPeriodData[0].period_shortname as string);

            // Validate outbound trips departures and data
            const outboundTrips = trips.filter((trip) => trip.path_id === testAttributes.periods[0].outbound_path_id);
            const { arrivalOffsets: outboundArrivalOffsets, departureOffsets: outboundDepartureOffsets } = calculateArrivalDepartureTimes(outboundPathData as PeriodSegmentData);
            expect(outboundTrips.map((trip) => trip.departure_time_seconds)).toEqual(expectedOutboundTripStart);
            for (let i = 0; i < outboundTrips.length; i++) {
                const currentTrip = outboundTrips[i];
                const expectedTripStartTimeSeconds = expectedOutboundTripStart[i];
                expect(currentTrip.arrival_time_seconds).toEqual(expectedTripStartTimeSeconds + outboundArrivalOffsets[outboundArrivalOffsets.length - 1]!)
                expect(currentTrip.node_departure_times_seconds).toEqual(outboundDepartureOffsets.map((departureOffset) => departureOffset === null ? null : departureOffset + expectedTripStartTimeSeconds));
                expect(currentTrip.node_arrival_times_seconds).toEqual(outboundArrivalOffsets.map((arrivalOffset) => arrivalOffset === null ? null : arrivalOffset + expectedTripStartTimeSeconds));
            }

            // Validate inbound trips departures and data
            const inboundTrips = trips.filter((trip) => trip.path_id === testAttributes.periods[0].inbound_path_id);
            expect(inboundTrips.map((trip) => trip.departure_time_seconds)).toEqual(expectedInboundTripStart);
            const { arrivalOffsets: inboundArrivalOffsets, departureOffsets: inboundDepartureOffsets } = calculateArrivalDepartureTimes(inboundPathData as PeriodSegmentData);
            for (let i = 0; i < inboundTrips.length; i++) {
                const currentTrip = inboundTrips[i];
                const expectedTripStartTimeSeconds = expectedInboundTripStart[i];
                expect(currentTrip.arrival_time_seconds).toEqual(expectedTripStartTimeSeconds + inboundArrivalOffsets[inboundArrivalOffsets.length - 1]!)
                expect(currentTrip.node_departure_times_seconds).toEqual(inboundDepartureOffsets.map((departureOffset) => departureOffset === null ? null : departureOffset + expectedTripStartTimeSeconds));
                expect(currentTrip.node_arrival_times_seconds).toEqual(inboundArrivalOffsets.map((arrivalOffset) => arrivalOffset === null ? null : arrivalOffset + expectedTripStartTimeSeconds));
            }

            // Validate calculated number of units or interval
            if (expectedUnitCount) {
                expect(schedule.attributes.periods[0].calculated_number_of_units).toEqual(expectedUnitCount);
            }
            if (expectedInterval) {
                expect(schedule.attributes.periods[0].calculated_interval_seconds).toEqual(expectedInterval);
            }

        });

    });

    describe('Asymmetric schedule strategy', () => {

        const inboundFirstDeparture = 10 * 60 * 60 + path.attributes.data.operatingTimeWithLayoverTimeSeconds!;

        // FIXME Unit count calculation does not work correctly. See https://github.com/chairemobilite/transition/issues/2262
        test.each([
            {
                description: 'frequency-based, one direction (no inbound path), same as symetric',
                setup: (scheduleAttributes: ScheduleTypes.ScheduleAttributes) => {
                    scheduleAttributes.periods[0].interval_seconds = 30 * 60;
                    scheduleAttributes.periods[0].inbound_interval_seconds = 20 * 60;
                    delete scheduleAttributes.periods[0].number_of_units;
                    delete scheduleAttributes.periods[0].inbound_path_id;
                },
                expectedOutboundTripStart: [0, 30, 60, 90].map((minuteOffset) => 10 * 60 * 60 + minuteOffset * 60),
                expectedInboundTripStart: [],
            }, {
                description: 'frequency-based, both directions, different intervals',
                setup: (scheduleAttributes: ScheduleTypes.ScheduleAttributes) => {
                    // Inbound interval is every 20 minutes instead of 30
                    scheduleAttributes.periods[0].interval_seconds = 30 * 60;
                    scheduleAttributes.periods[0].inbound_interval_seconds = 20 * 60;
                    delete scheduleAttributes.periods[0].number_of_units;
                },
                expectedOutboundTripStart: [0, 30, 60, 90].map((minuteOffset) => 10 * 60 * 60 + minuteOffset * 60),
                // Inbound departure time are not offset by the cycle for this strategy
                expectedInboundTripStart: [0, 20, 40, 60, 80, 100].map((minuteOffset) => 10 * 60 * 60 + minuteOffset * 60),
            }, {
                description: 'frequency-based, outbound path is much longer than inbound and longer than interval',
                setup: (scheduleAttributes: ScheduleTypes.ScheduleAttributes) => {
                    // Set the outbound path to the one with travel time multiplied by 5, with 20 minutes interval
                    scheduleAttributes.periods[0].outbound_path_id = outboundPathWithTravelTimeMultiplier5.getId();
                    scheduleAttributes.periods[0].interval_seconds = 20 * 60;
                    scheduleAttributes.periods[0].inbound_interval_seconds = 15 * 60;
                    delete scheduleAttributes.periods[0].number_of_units;
                },
                outboundPathData: outboundPathWithTravelTimeMultiplier5.attributes.data,
                expectedOutboundTripStart: [0, 20, 40, 60, 80, 100].map((minuteOffset) => 10 * 60 * 60 + minuteOffset * 60),
                // Inbound departure time are not offset by the cycle for this strategy
                expectedInboundTripStart: [0, 15, 30, 45, 60, 75, 90, 105].map((minuteOffset) => 10 * 60 * 60 + minuteOffset * 60),
                // Divide the cycle time by the total cycle time to get the unit count
                expectedUnitCount: (outboundPathWithTravelTimeMultiplier5.attributes.data.operatingTimeWithLayoverTimeSeconds! + returnPath.attributes.data.operatingTimeWithLayoverTimeSeconds!) / (20 * 60)
            }, {
                description: 'frequency-based, inbound path is much longer than outbound and longer than interval',
                setup: (scheduleAttributes: ScheduleTypes.ScheduleAttributes) => {
                    // Set the inbound path to the one with travel time multiplied by 5, with 20 minutes interval
                    scheduleAttributes.periods[0].inbound_path_id = inboundPathWithTravelTimeMultiplier5.getId();
                    scheduleAttributes.periods[0].interval_seconds = 20 * 60;
                    scheduleAttributes.periods[0].inbound_interval_seconds = 15 * 60;
                    delete scheduleAttributes.periods[0].number_of_units;
                },
                inboundPathData: inboundPathWithTravelTimeMultiplier5.attributes.data,
                expectedOutboundTripStart: [0, 20, 40, 60, 80, 100].map((minuteOffset) => 10 * 60 * 60 + minuteOffset * 60),
                // Offset inbound departure by the time of the first departure
                expectedInboundTripStart: [0, 15, 30, 45, 60, 75, 90, 105].map((minuteOffset) => 10 * 60 * 60 + minuteOffset * 60),
                // Divide the cycle time by the time between outbound departure trip to get the unit count
                expectedUnitCount: (path.attributes.data.operatingTimeWithLayoverTimeSeconds! + inboundPathWithTravelTimeMultiplier5.attributes.data.operatingTimeWithLayoverTimeSeconds!) / (20 * 60)
            }, {
                description: 'frequency-based, with time variants',
                setup: (scheduleAttributes: ScheduleTypes.ScheduleAttributes) => {
                    // Create a new service for this schedule
                    const newServiceId = uuidV4();
                    scheduleAttributes.service_id = newServiceId;
                    // Add a time variant to `path` and `returnPath`, equivalent to the travel time multiplier 5
                    addTimeVariantFor(path, {
                        serviceId: newServiceId,
                        periodData: [{
                            periodShortname: scheduleAttributes.periods[0].period_shortname!,
                            travelTimeMultiplier: 5
                        }]
                    });
                    addTimeVariantFor(returnPath, {
                        serviceId: newServiceId,
                        periodData: [{
                            periodShortname: scheduleAttributes.periods[0].period_shortname!,
                            travelTimeMultiplier: 5
                        }]
                    });
                    scheduleAttributes.periods[0].interval_seconds = 20 * 60;
                    scheduleAttributes.periods[0].inbound_interval_seconds = 15 * 60;
                    delete scheduleAttributes.periods[0].number_of_units;
                },
                // The time variant is equivalent to outboundPathWithTravelTimeMultiplier5
                outboundPathData: outboundPathWithTravelTimeMultiplier5.attributes.data,
                inboundPathData: inboundPathWithTravelTimeMultiplier5.attributes.data,
                expectedOutboundTripStart: [0, 20, 40, 60, 80, 100].map((minuteOffset) => 10 * 60 * 60 + minuteOffset * 60),
                // Inbound departure time are not offset by the cycle for this strategy
                expectedInboundTripStart: [0, 15, 30, 45, 60, 75, 90, 105].map((minuteOffset) => 10 * 60 * 60 + minuteOffset * 60),
                // Divide the cycle time by the total cycle time to get the unit count
                expectedUnitCount: (outboundPathWithTravelTimeMultiplier5.attributes.data.operatingTimeWithLayoverTimeSeconds! + inboundPathWithTravelTimeMultiplier5.attributes.data.operatingTimeWithLayoverTimeSeconds!) / (20 * 60)
            }, {
                description: 'unit-based, both directions',
                setup: (scheduleAttributes: ScheduleTypes.ScheduleAttributes) => {
                    delete scheduleAttributes.periods[0].interval_seconds;
                    scheduleAttributes.periods[0].number_of_units = 2;
                },
                // Paths are symetric, so the operatingTimeWithLayoverTimeSeconds would be the offset between trips
                expectedOutboundTripStart: Array(Math.ceil((119 * 60) / path.attributes.data.operatingTimeWithLayoverTimeSeconds!)).fill(0).map((_, index) => 10 * 60 * 60 + index * path.attributes.data.operatingTimeWithLayoverTimeSeconds!),
                // There are 2 complete units and the trips are symetric, one units starts the period for the inbound path
                expectedInboundTripStart: Array(Math.ceil((119 * 60) / path.attributes.data.operatingTimeWithLayoverTimeSeconds!)).fill(0).map((_, index) => 10 * 60 * 60 + index * path.attributes.data.operatingTimeWithLayoverTimeSeconds!),
                // Divide the cycle time by the number of units to get interval
                expectedInterval: (path.attributes.data.operatingTimeWithLayoverTimeSeconds! + returnPath.attributes.data.operatingTimeWithLayoverTimeSeconds!) / 2
            }, {
                description: 'unit-based, one direction (no inbound path)',
                setup: (scheduleAttributes: ScheduleTypes.ScheduleAttributes) => {
                    delete scheduleAttributes.periods[0].interval_seconds;
                    delete scheduleAttributes.periods[0].inbound_path_id;
                    scheduleAttributes.periods[0].number_of_units = 2;
                },
                // Paths between trips is the outbound time divided by the unit count, rounded to the minute
                expectedOutboundTripStart: Array(
                    Math.ceil((119 * 60) /
                        (
                            Math.ceil(path.attributes.data.operatingTimeWithLayoverTimeSeconds! / 2 / 60)
                            * 60
                        )
                    )).fill(0).map((_, index) => 10 * 60 * 60 + index * (
                            Math.ceil(path.attributes.data.operatingTimeWithLayoverTimeSeconds! / 2 / 60)
                            * 60
                        )),
                // No inbound trips
                expectedInboundTripStart: [],
                // Divide the cycle time by the number of units, rounding at latest minute for
                expectedInterval: Math.ceil(path.attributes.data.operatingTimeWithLayoverTimeSeconds! / 2 / 60) * 60
            }, {
                description: 'unit-based, one direction (no inbound path), with seconds allowed (no minute rounding)',
                setup: (scheduleAttributes: ScheduleTypes.ScheduleAttributes) => {
                    delete scheduleAttributes.periods[0].interval_seconds;
                    delete scheduleAttributes.periods[0].inbound_path_id;
                    scheduleAttributes.periods[0].number_of_units = 2;
                    scheduleAttributes.allow_seconds_based_schedules = true;
                },
                // Paths between trips is the outbound time divided by the unit count, rounded to the minute
                expectedOutboundTripStart: Array(
                    Math.ceil((119 * 60) / (path.attributes.data.operatingTimeWithLayoverTimeSeconds! / 2))
                ).fill(0).map((_, index) => 10 * 60 * 60 + index * path.attributes.data.operatingTimeWithLayoverTimeSeconds! / 2),
                // No inbound trips
                expectedInboundTripStart: [],
                // Divide the cycle time by the number of units, rounding at latest minute for
                expectedInterval: path.attributes.data.operatingTimeWithLayoverTimeSeconds! / 2
            }
        ])('$description', ({ setup, expectedOutboundTripStart, expectedInboundTripStart, expectedInterval, outboundPathData = path.attributes.data, inboundPathData = returnPath.attributes.data }) => {
            const testAttributes = _cloneDeep(scheduleAttributesForGeneration);
            // Change the test attributes to match desired test case
            setup(testAttributes);
            testAttributes.calculation_mode = ScheduleTypes.ScheduleCalculationMode.ASYMMETRIC

            // Create schedule, then request to generate trips for test period
            const schedule = new Schedule(testAttributes, true, collectionManager);
            const { trips } = schedule.generateForPeriod(defaultTestPeriodData[0].period_shortname as string);

            // Validate outbound trips departures and data
            const outboundTrips = trips.filter((trip) => trip.path_id === testAttributes.periods[0].outbound_path_id);
            const { arrivalOffsets: outboundArrivalOffsets, departureOffsets: outboundDepartureOffsets } = calculateArrivalDepartureTimes(outboundPathData as PeriodSegmentData);
            expect(outboundTrips.map((trip) => trip.departure_time_seconds)).toEqual(expectedOutboundTripStart);
            for (let i = 0; i < outboundTrips.length; i++) {
                const currentTrip = outboundTrips[i];
                const expectedTripStartTimeSeconds = expectedOutboundTripStart[i];
                expect(currentTrip.arrival_time_seconds).toEqual(expectedTripStartTimeSeconds + outboundArrivalOffsets[outboundArrivalOffsets.length - 1]!)
                expect(currentTrip.node_departure_times_seconds).toEqual(outboundDepartureOffsets.map((departureOffset) => departureOffset === null ? null : departureOffset + expectedTripStartTimeSeconds));
                expect(currentTrip.node_arrival_times_seconds).toEqual(outboundArrivalOffsets.map((arrivalOffset) => arrivalOffset === null ? null : arrivalOffset + expectedTripStartTimeSeconds));
            }

            // Validate inbound trips departures and data
            const inboundTrips = trips.filter((trip) => trip.path_id === testAttributes.periods[0].inbound_path_id);
            expect(inboundTrips.map((trip) => trip.departure_time_seconds)).toEqual(expectedInboundTripStart);
            const { arrivalOffsets: inboundArrivalOffsets, departureOffsets: inboundDepartureOffsets } = calculateArrivalDepartureTimes(inboundPathData as PeriodSegmentData);
            for (let i = 0; i < inboundTrips.length; i++) {
                const currentTrip = inboundTrips[i];
                const expectedTripStartTimeSeconds = expectedInboundTripStart[i];
                expect(currentTrip.arrival_time_seconds).toEqual(expectedTripStartTimeSeconds + inboundArrivalOffsets[inboundArrivalOffsets.length - 1]!)
                expect(currentTrip.node_departure_times_seconds).toEqual(inboundDepartureOffsets.map((departureOffset) => departureOffset === null ? null : departureOffset + expectedTripStartTimeSeconds));
                expect(currentTrip.node_arrival_times_seconds).toEqual(inboundArrivalOffsets.map((arrivalOffset) => arrivalOffset === null ? null : arrivalOffset + expectedTripStartTimeSeconds));
            }

            // FIXME Validate the unit count when https://github.com/chairemobilite/transition/issues/2262 is fixed
            // Validate calculated interval
            if (expectedInterval) {
                expect(schedule.attributes.periods[0].calculated_interval_seconds).toEqual(expectedInterval);
            }

        });
    });

    describe('generates trips when operatingTimeWithLayoverTimeSeconds is fractional', () => {
        // 540.7 ceils to 541 (trunc/round-down would be 540); 540.3 ceils to 541 (trunc/round would be 540)
        const outboundDurationSeconds = 540.7;
        const inboundDurationSeconds = 540.3;
        const intervalSeconds = minutesToSeconds(15) as number;
        let tripsByDirection: {
            outbound: ScheduleTypes.SchedulePeriodTrip[];
            inbound: ScheduleTypes.SchedulePeriodTrip[];
        };
        let calculatedNumberOfUnits: number | undefined;

        beforeEach(() => {
            const localPathCollection = new PathCollection([], {});
            const localCollectionManager = new CollectionManager(null);
            const outbound = getPathObject({ lineId, pathCollection: localPathCollection }, 'smallReal');
            const inbound = getPathObject({ lineId, pathCollection: localPathCollection }, 'smallReal');
            inbound.attributes.direction = 'inbound';
            outbound.attributes.data.operatingTimeWithLayoverTimeSeconds = outboundDurationSeconds;
            inbound.attributes.data.operatingTimeWithLayoverTimeSeconds = inboundDurationSeconds;

            localCollectionManager.add(
                'lines',
                new LineCollection([new Line({ id: lineId, path_ids: [outbound.getId(), inbound.getId()] }, false)], {})
            );
            localCollectionManager.add('paths', localPathCollection);

            const testAttributes = _cloneDeep(scheduleAttributesForGeneration);
            const testPeriods = _cloneDeep(defaultTestPeriodData);
            testPeriods[0].interval_seconds = intervalSeconds;
            testPeriods[0].outbound_path_id = outbound.getId();
            testPeriods[0].inbound_path_id = inbound.getId();
            testAttributes.periods = testPeriods;

            const schedule = new Schedule(testAttributes, true, localCollectionManager);
            const { trips } = schedule.generateForPeriod(testPeriods[0].period_shortname as string);
            tripsByDirection = {
                outbound: trips.filter((trip) => trip.path_id === outbound.getId()),
                inbound: trips.filter((trip) => trip.path_id === inbound.getId())
            };
            calculatedNumberOfUnits = schedule.attributes.periods[0].calculated_number_of_units;
        });

        test.each([['outbound'], ['inbound']] as const)('%s trip count is greater than zero', (direction) => {
            expect(tripsByDirection[direction].length).toBeGreaterThan(0);
        });

        test('ceils both path durations to whole seconds before scheduling', () => {
            const periodStart = timeStrToSecondsSinceMidnight('10:00') as number;
            // Unit 0's return starts after ceil(540.7)=541s; trunc would be 540s.
            expect(tripsByDirection.inbound.map((trip) => trip.departure_time_seconds)).toContain(
                periodStart + Math.ceil(outboundDurationSeconds)
            );
            // Cycle is ceil(540.7)+ceil(540.3)=1082; trunc 1080, round 1081.
            expect(calculatedNumberOfUnits).toEqual(
                (Math.ceil(outboundDurationSeconds) + Math.ceil(inboundDurationSeconds)) / intervalSeconds
            );
        });
    });

});

describe('getClonedAttributes', () => {
    test('should properly remove specific fields when deleteSpecifics is true', () => {
        // Create a Schedule object with specific attributes to be removed
        const scheduleId = uuidV4();
        const testSchedule = new Schedule({
            id: scheduleId,
            integer_id: 123,
            line_id: lineId,
            service_id: serviceId,
            periods_group_shortname: 'test_group',
            periods: [
                {
                    id: uuidV4(),
                    integer_id: 456,
                    schedule_id: 789,
                    created_at: '2022-01-01',
                    updated_at: '2022-01-02',
                    period_shortname: 'test_period',
                    start_at_hour: 8,
                    end_at_hour: 18,
                    trips: [
                        {
                            id: uuidV4(),
                            integer_id: 999,
                            schedule_period_id: 456,
                            created_at: '2022-01-01',
                            updated_at: '2022-01-02',
                            path_id: pathId,
                            departure_time_seconds: 28800, // 8:00
                            arrival_time_seconds: 29400,   // 8:10
                            node_arrival_times_seconds: [null, 28900, 29400],
                            node_departure_times_seconds: [28800, 29000, null],
                            nodes_can_board: [true, true, false],
                            nodes_can_unboard: [false, true, true]
                        }
                    ]
                }
            ]
        }, true);

        // Get cloned attributes with deleteSpecifics=true
        const clonedAttributes = testSchedule.getClonedAttributes(true);

        // Check that specific fields have been properly removed

        // 1. Check at the schedule level
        // It seems that the id is also removed when deleteSpecifics=true
        expect(clonedAttributes).not.toHaveProperty('id');
        expect(clonedAttributes).not.toHaveProperty('integer_id');

        // But we verify that the essential properties are preserved
        expect(clonedAttributes).toHaveProperty('line_id', lineId);
        expect(clonedAttributes).toHaveProperty('service_id', serviceId);

        // 2. Check at the periods level
        expect(clonedAttributes.periods).toBeDefined();

        // Ensure that periods exist before accessing them
        if (clonedAttributes.periods) {
            expect(clonedAttributes.periods.length).toBe(1);

            const period = clonedAttributes.periods[0];
            expect(period).not.toHaveProperty('id');
            expect(period).not.toHaveProperty('integer_id');
            expect(period).not.toHaveProperty('schedule_id');
            expect(period).not.toHaveProperty('created_at');
            expect(period).not.toHaveProperty('updated_at');
            expect(period).toHaveProperty('period_shortname', 'test_period');

            // 3. Check at the trips level
            expect(period.trips).toBeDefined();

            // Ensure that trips exist before accessing them
            if (period.trips) {
                expect(period.trips.length).toBe(1);

                const trip = period.trips[0];
                expect(trip).not.toHaveProperty('id');
                expect(trip).not.toHaveProperty('integer_id');
                expect(trip).not.toHaveProperty('schedule_period_id');
                expect(trip).not.toHaveProperty('created_at');
                expect(trip).not.toHaveProperty('updated_at');
                expect(trip).toHaveProperty('path_id', pathId);
                expect(trip).toHaveProperty('departure_time_seconds', 28800);
            } else {
                fail('Period trips is undefined');
            }
        } else {
            fail('Cloned attributes periods is undefined');
        }
    });

    test('should keep specific fields when deleteSpecifics is false', () => {
        // Create a Schedule object with specific attributes
        const scheduleId = uuidV4();
        const periodId = uuidV4();
        const tripId = uuidV4();

        const testSchedule = new Schedule({
            id: scheduleId,
            integer_id: 123,
            line_id: lineId,
            service_id: serviceId,
            periods_group_shortname: 'test_group',
            periods: [
                {
                    id: periodId,
                    integer_id: 456,
                    schedule_id: 789,
                    created_at: '2022-01-01',
                    updated_at: '2022-01-02',
                    period_shortname: 'test_period',
                    start_at_hour: 8,
                    end_at_hour: 18,
                    trips: [
                        {
                            id: tripId,
                            integer_id: 999,
                            schedule_period_id: 456,
                            created_at: '2022-01-01',
                            updated_at: '2022-01-02',
                            path_id: pathId,
                            departure_time_seconds: 28800,
                            arrival_time_seconds: 29400
                        }
                    ]
                }
            ]
        }, true);

        // Get cloned attributes with deleteSpecifics=false
        const clonedAttributes = testSchedule.getClonedAttributes(false);

        // Check that specific fields have been retained

        // 1. Check at the schedule level
        expect(clonedAttributes).toHaveProperty('id', scheduleId);
        expect(clonedAttributes).toHaveProperty('integer_id', 123);

        // 2. Check at the periods level
        expect(clonedAttributes.periods).toBeDefined();

        if (clonedAttributes.periods && clonedAttributes.periods.length > 0) {
            const period = clonedAttributes.periods[0];
            expect(period).toHaveProperty('id', periodId);
            expect(period).toHaveProperty('integer_id', 456);
            expect(period).toHaveProperty('schedule_id', 789);
            expect(period).toHaveProperty('created_at', '2022-01-01');
            expect(period).toHaveProperty('updated_at', '2022-01-02');

            // 3. Check at the trips level
            expect(period.trips).toBeDefined();

            // Ensure that trips exist before accessing them
            if (period.trips && period.trips.length > 0) {
                const trip = period.trips[0];
                expect(trip).toHaveProperty('id', tripId);
                expect(trip).toHaveProperty('integer_id', 999);
                expect(trip).toHaveProperty('schedule_period_id', 456);
                expect(trip).toHaveProperty('created_at', '2022-01-01');
                expect(trip).toHaveProperty('updated_at', '2022-01-02');
            } else {
                fail('Period trips is undefined or empty');
            }
        } else {
            fail('Cloned attributes periods is undefined or empty');
        }
    });
});

describe('Schedule static methods', () => {
    test('getPluralName should return "schedules"', () => {
        expect(Schedule.getPluralName()).toBe('schedules');
    });

    test('getCapitalizedPluralName should return "Schedules"', () => {
        expect(Schedule.getCapitalizedPluralName()).toBe('Schedules');
    });

    test('getDisplayName should return the displayName property', () => {
        // we can verify that getDisplayName returns a non-empty value
        const displayName = Schedule.getDisplayName();
        expect(displayName).toBeDefined();
        expect(typeof displayName).toBe('string');
        expect(displayName.length).toBeGreaterThan(0);

        expect(displayName).toBe('Schedule');
    });
});
