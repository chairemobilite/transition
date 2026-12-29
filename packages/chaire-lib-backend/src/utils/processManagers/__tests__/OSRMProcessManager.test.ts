/*
 * Copyright 2022, Polytechnique Montreal and contributors
 *
 * This file is licensed under the MIT License.
 * License text available at https://opensource.org/licenses/MIT
 */
import path from 'path';
const mockSpawn = require('mock-spawn');

let osrmSpawn = mockSpawn();
require('child_process').spawn = osrmSpawn;

import { directoryManager } from '../../filesystem/directoryManager';
import { fileManager } from '../../filesystem/fileManager';
import _cloneDeep from 'lodash/cloneDeep';
import OSRMProcessManager from '../OSRMProcessManager';
import OSRMServicePreparation from '../OSRMServicePreparation';
import OSRMService from '../../osrm/OSRMService';
import OSRMMode from '../../osrm/OSRMMode';
import config, { setProjectConfiguration } from '../../../config/server.config';
import { RoutingMode } from 'chaire-lib-common/lib/config/routingModes';
import ServerConfig from '../../../config/ServerConfig';

// Mock process.kill to make sure we don't kill random processes
//const mockKill = jest.fn();
//mockKill.mockName("Mock Process.Kill()");
//mockKill.mockImplementation((pid, signal?) => {console.log(`Fake killing process ${pid}`); return true;});
//global.process.kill = mockKill;
jest.setTimeout(30000);

const existingOsmFilePath = path.normalize(`${__dirname}/../../../../../../tests/files/osm_network_data.osm`);

// Clone the original config to reset it after each test
const originalTestConfig = _cloneDeep(config);

beforeAll((done) => {
    directoryManager.emptyDirectory('osrm');
    done();
});

afterAll((done) => {

    //TODO Since we mocked spawn, we don't need to really kill the process at the end
    // Investigate if we need other clean up
    //await OSRMProcessManager.stop({
    //  mode: 'walking'
    //});
    directoryManager.emptyDirectory('osrm');
    done();
});

describe('OSRM Service Manager', () => {

    beforeEach(() => {
        const verbose = false; // make it true to see additional verbose output
        osrmSpawn = mockSpawn(verbose);
        osrmSpawn.setStrategy(null);
        require('child_process').spawn = osrmSpawn;
        setProjectConfiguration(originalTestConfig);
    });

    test('does not report a disabled OSRM mode, even when its server responds', async () => {
        setProjectConfiguration({
            routing: {
                walking: { engines: { osrmRouting: { enabled: false } } }
            } as any
        });
        const availabilityMock = jest.spyOn(OSRMMode.prototype, 'isAvailable').mockResolvedValue(true);

        expect(await OSRMProcessManager.routingModeIsAvailable('walking')).toBe(false);
        expect(availabilityMock).not.toHaveBeenCalled();
        availabilityMock.mockRestore();
    });

    test('reports an enabled OSRM mode when its server responds', async () => {
        setProjectConfiguration({
            routing: {
                walking: { engines: { osrmRouting: { enabled: true } } }
            } as any
        });
        const availabilityMock = jest.spyOn(OSRMMode.prototype, 'isAvailable').mockResolvedValue(true);

        expect(await OSRMProcessManager.routingModeIsAvailable('walking')).toBe(true);
        expect(availabilityMock).toHaveBeenCalledTimes(1);
        availabilityMock.mockRestore();
    });

    test('does not report an enabled OSRM mode when its server does not respond', async () => {
        setProjectConfiguration({
            routing: {
                walking: { engines: { osrmRouting: { enabled: true } } }
            } as any
        });
        const availabilityMock = jest.spyOn(OSRMMode.prototype, 'isAvailable').mockResolvedValue(false);

        expect(await OSRMProcessManager.routingModeIsAvailable('walking')).toBe(false);
        expect(availabilityMock).toHaveBeenCalledTimes(1);

        availabilityMock.mockRestore();
    });

    test('isolates OSRM availability probes that throw or reject', async () => {
        const syncError = new Error('invalid OSRM mode');
        const asyncError = new Error('OSRM probe failed');
        jest.spyOn(ServerConfig, 'getAllModesForEngine').mockReturnValue(['walking', 'cycling', 'driving']);
        setProjectConfiguration({
            routing: {
                walking: { engines: { osrmRouting: { enabled: true } } },
                cycling: { engines: { osrmRouting: { enabled: true } } },
                driving: { engines: { osrmRouting: { enabled: true } } }
            } as any
        });
        const availabilityMock = jest
            .spyOn(OSRMMode.prototype, 'isAvailable')
            .mockImplementationOnce(() => {
                throw syncError;
            })
            .mockImplementationOnce(() => Promise.reject(asyncError))
            .mockResolvedValue(true);
        const warningMock = jest.spyOn(console, 'warn').mockImplementation();

        try {
            expect(await OSRMProcessManager.availableRoutingModes()).toEqual(['driving']);
            expect(warningMock).toHaveBeenCalledWith(
                'OSRM availability probe failed for mode "walking"; treating it as unavailable',
                syncError
            );
            expect(warningMock).toHaveBeenCalledWith(
                'OSRM availability probe failed for mode "cycling"; treating it as unavailable',
                asyncError
            );
        } finally {
            availabilityMock.mockRestore();
            jest.restoreAllMocks();
        }
    });

    test('should extract, contract and/or prepare osm file for single mode walking with default config', async () => {

        osrmSpawn.sequence.add(osrmSpawn.simple(0 /* exit code */, '[info] To prepare the data for routing, run:' /* stdout */));
        osrmSpawn.sequence.add(osrmSpawn.simple(0 /* exit code */, '[info] finished preprocessing' /* stdout */));
        osrmSpawn.sequence.add(osrmSpawn.simple(0 /* exit code */, '[info] To prepare the data for routing, run:' /* stdout */));
        osrmSpawn.sequence.add(osrmSpawn.simple(0 /* exit code */, '[info] finished preprocessing' /* stdout */));

        const extractResult = await OSRMServicePreparation.extract({
            osmFilePath: existingOsmFilePath,
            mode: 'walking'
        });
        expect(extractResult.status).toBe('extracted');
        expect(osrmSpawn.calls[0].command).toBe('osrm-extract');
        const args0 = osrmSpawn.calls[0].args;
        expect(args0.length).toBe(2);
        expect(args0[0]).toMatch(/(utils\/processManagers\/osrmProfiles\/walking.lua)/i);

        const contractResult = await OSRMServicePreparation.contract({
            mode: 'walking'
        });
        expect(contractResult.status).toBe('contracted');
        expect(osrmSpawn.calls[1].command).toBe('osrm-contract');

        const prepareResult = await OSRMServicePreparation.prepare(existingOsmFilePath, ['walking']) ;
        expect(prepareResult.status).toBe('prepared');
        expect(osrmSpawn.calls[2].command).toBe('osrm-extract');
        expect(osrmSpawn.calls[2].args).toEqual(args0);
        expect(osrmSpawn.calls[3].command).toBe('osrm-contract');

    });

    test('should extract, contract and/or prepare osm file for all modes with default config', async () => {

        osrmSpawn.sequence.add(osrmSpawn.simple(0 /* exit code */, '[info] To prepare the data for routing, run:' /* stdout */));
        osrmSpawn.sequence.add(osrmSpawn.simple(0 /* exit code */, '[info] finished preprocessing' /* stdout */));
        osrmSpawn.sequence.add(osrmSpawn.simple(0 /* exit code */, '[info] To prepare the data for routing, run:' /* stdout */));
        osrmSpawn.sequence.add(osrmSpawn.simple(0 /* exit code */, '[info] finished preprocessing' /* stdout */));
        osrmSpawn.sequence.add(osrmSpawn.simple(0 /* exit code */, '[info] To prepare the data for routing, run:' /* stdout */));
        osrmSpawn.sequence.add(osrmSpawn.simple(0 /* exit code */, '[info] finished preprocessing' /* stdout */));
        osrmSpawn.sequence.add(osrmSpawn.simple(0 /* exit code */, '[info] To prepare the data for routing, run:' /* stdout */));
        osrmSpawn.sequence.add(osrmSpawn.simple(0 /* exit code */, '[info] finished preprocessing' /* stdout */));
        osrmSpawn.sequence.add(osrmSpawn.simple(0 /* exit code */, '[info] To prepare the data for routing, run:' /* stdout */));
        osrmSpawn.sequence.add(osrmSpawn.simple(0 /* exit code */, '[info] finished preprocessing' /* stdout */));

        const prepareResult = await OSRMServicePreparation.prepare(existingOsmFilePath);
        expect(prepareResult.status).toBe('prepared');
        expect(osrmSpawn.calls[0].command).toBe('osrm-extract');
        expect(osrmSpawn.calls[1].command).toBe('osrm-contract');
        expect(osrmSpawn.calls[2].command).toBe('osrm-extract');
        expect(osrmSpawn.calls[3].command).toBe('osrm-contract');
        expect(osrmSpawn.calls[4].command).toBe('osrm-extract');
        expect(osrmSpawn.calls[5].command).toBe('osrm-contract');
        expect(osrmSpawn.calls[6].command).toBe('osrm-extract');
        expect(osrmSpawn.calls[7].command).toBe('osrm-contract');
        expect(osrmSpawn.calls[8].command).toBe('osrm-extract');
        expect(osrmSpawn.calls[9].command).toBe('osrm-contract');

    });

    test('should extract, contract and/or prepare osm file for single mode walking with custom config', async () => {

        osrmSpawn.sequence.add(osrmSpawn.simple(0 /* exit code */, '[info] To prepare the data for routing, run:' /* stdout */));
        osrmSpawn.sequence.add(osrmSpawn.simple(0 /* exit code */, '[info] finished preprocessing' /* stdout */));

        const prepareResult = await OSRMServicePreparation.prepare(existingOsmFilePath, ['walking'], 'custom');
        expect(prepareResult.status).toBe('prepared');

        expect(osrmSpawn.calls.length).toBe(2);
        expect(osrmSpawn.calls[0].command).toBe('osrm-extract');
        const args0 = osrmSpawn.calls[0].args;
        expect(args0.length).toBe(2);
        expect(args0[0]).toMatch(/(utils\/processManagers\/osrmProfiles\/walking.lua)/i);
        expect(args0[1]).toMatch(/(custom_walking\/custom_walking.osm)/i);
        expect(osrmSpawn.calls[1].command).toBe('osrm-contract');

    });

    test('should extract, contract and/or prepare osm file for single mode walking with no prefix', async () => {

        osrmSpawn.sequence.add(osrmSpawn.simple(0 /* exit code */, '[info] To prepare the data for routing, run:' /* stdout */));
        osrmSpawn.sequence.add(osrmSpawn.simple(0 /* exit code */, '[info] finished preprocessing' /* stdout */));

        const prepareResult = await OSRMServicePreparation.prepare(existingOsmFilePath, ['walking'], '');
        expect(prepareResult.status).toBe('prepared');

        expect(osrmSpawn.calls.length).toBe(2);
        expect(osrmSpawn.calls[0].command).toBe('osrm-extract');
        const args0 = osrmSpawn.calls[0].args;
        expect(args0.length).toBe(2);
        expect(args0[0]).toMatch(/(utils\/processManagers\/osrmProfiles\/walking.lua)/i);
        expect(args0[1]).toMatch(/(walking\/walking.osm)/i);
        expect(osrmSpawn.calls[1].command).toBe('osrm-contract');

    });

    test('should return an error if osm file does not exists', async () => {

        osrmSpawn.sequence.add(osrmSpawn.simple(0 /* exit code */, null, '[error] Input file not found'));

        const prepareResult = await OSRMServicePreparation.prepare(directoryManager.getAbsolutePath('imports/osm_network_data2.osm'), ['walking'], '');
        expect(prepareResult.status).toBe('error');
        expect(osrmSpawn.calls[0].command).toBe('osrm-extract');

    });

    test.skip('should route walking correctly', async () => {

        osrmSpawn.sequence.add(osrmSpawn.simple(0 /* exit code */, '[info] To prepare the data for routing, run:' /* stdout */));
        osrmSpawn.sequence.add(osrmSpawn.simple(0 /* exit code */, '[info] finished preprocessing' /* stdout */));
        osrmSpawn.sequence.add(osrmSpawn.simple(0 /* exit code */, 'running and waiting for requests' /* stdout */));

        const prepareResult = await OSRMServicePreparation.prepare(existingOsmFilePath, ['walking']);
        expect(prepareResult.status).toBe('prepared');

        const osrmServerStatus = await OSRMProcessManager.start({
            mode: 'walking'
        });
        expect(osrmServerStatus.status.includes('started', 'already_running')).toBe(true);

    });

    // TODO is this test title the right one?
    test('should start only walking and update preferences', async () => {

        setProjectConfiguration({
            routing: {
                driving: { engines: { osrmRouting: { port: 7999 } } },
                bus_suburb: { engines: { osrmRouting: { port: 7889 } } },
                bus_urban: { engines: { osrmRouting: { port: 7879 } } }
            } as any
        });

        // Clean up pids file, so that configureAllOsrmServers to not attempt a restart and try to kill
        // a random process
        fileManager.deleteFile('pids/osrmMode__driving__port7999.pid');
        osrmSpawn.sequence.add(osrmSpawn.simple(0 /* exit code */, '[info] To prepare the data for routing, run:' /* stdout */));
        osrmSpawn.sequence.add(osrmSpawn.simple(0 /* exit code */, '[info] finished preprocessing' /* stdout */));
        osrmSpawn.sequence.add(osrmSpawn.simple(0 /* exit code */, 'running and waiting for requests' /* stdout */));
        osrmSpawn.sequence.add(osrmSpawn.simple(0 /* exit code */, null, 'required files are missing, cannot continue'));
        osrmSpawn.sequence.add(osrmSpawn.simple(0 /* exit code */, null, 'required files are missing, cannot continue'));

        const prepareResult = await OSRMServicePreparation.prepare(existingOsmFilePath, ['walking']);
        expect(prepareResult.status).toBe('prepared');

        const osrmModes = ServerConfig.getAllModesForEngine('osrmRouting');

        // Make sure the list of osrms to auto-start is longer than 1
        const autoStartOsrm : RoutingMode[] = [];
        for (const routingModeStr of osrmModes) {
            const routingMode = routingModeStr as RoutingMode;
            const osrmConfig = ServerConfig.getRoutingEngineConfigForMode(routingMode, 'osrmRouting');
            if (osrmConfig.autoStart === true) {
                autoStartOsrm.push(routingMode);
            }
        }

        await OSRMProcessManager.configureAllOsrmServers();

        expect(osrmSpawn.calls[2].command).toBe('osrm-routed');
        expect(osrmSpawn.calls[3].command).toBe('osrm-routed');
        expect(osrmSpawn.calls[4].command).toBe('osrm-routed');

        const availableOsrms : string[] = [];
        for (const routingModeStr of osrmModes) {
            const routingMode = routingModeStr as RoutingMode;
            const osrmConfig = ServerConfig.getRoutingEngineConfigForMode(routingMode, 'osrmRouting');
            if (osrmConfig.enabled === true) {
                availableOsrms.push(routingMode);
            }
        }

        const containsAll = (baseArray: string[], contained: string[]): boolean => contained.every((v) => baseArray.includes(v));
        expect(containsAll(autoStartOsrm, availableOsrms)).toBe(true);
        expect(containsAll(availableOsrms, autoStartOsrm)).toBe(false);

    });

    test('should not start servers if start is not request, even if autostart is true', async () => {

        setProjectConfiguration({
            routing: {
                bus_suburb: { engines: { osrmRouting: { enabled: false } } },
                bus_urban: { engines: { osrmRouting: { enabled: false } } }
            } as any
        });

        // Clean up pids file, so that configureAllOsrmServers to not attempt a restart and try to kill
        // a random process
        fileManager.deleteFile('pids/osrmMode__driving__port7000.pid');

        const osrmModes = ServerConfig.getAllModesForEngine('osrmRouting');

        // Make sure the list of osrms to auto-start is longer than 1
        const autoStartOsrm : string[] = [];
        for (const routingModeStr of osrmModes) {
            const routingMode = routingModeStr as RoutingMode;
            const osrmConfig = ServerConfig.getRoutingEngineConfigForMode(routingMode, 'osrmRouting');
            if (osrmConfig.autoStart === true) {
                autoStartOsrm.push(routingMode);
            }
        }

        await OSRMProcessManager.configureAllOsrmServers(false);

        expect(osrmSpawn.calls.length).toBe(0);

        const availableOsrms : string[] = [];
        for (const routingModeStr of osrmModes) {
            const routingMode = routingModeStr as RoutingMode;
            const osrmConfig = ServerConfig.getRoutingEngineConfigForMode(routingMode, 'osrmRouting');
            if (osrmConfig.enabled === true) {
                availableOsrms.push(routingMode);
            }
        }

        const containsAll = (baseArray: string[], contained: string[]): boolean => contained.every((v) => baseArray.includes(v));
        expect(containsAll(autoStartOsrm, availableOsrms)).toBe(true);
        expect(containsAll(availableOsrms, autoStartOsrm)).toBe(false);

        for (let i = 0; i < availableOsrms.length; i++) {
            expect(OSRMService.getMode(availableOsrms[i] as RoutingMode)).toBeDefined();
        }

    });

});
