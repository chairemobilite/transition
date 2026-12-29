/*
 * Copyright 2026, Polytechnique Montreal and contributors
 *
 * This file is licensed under the MIT License.
 * License text available at https://opensource.org/licenses/MIT
 */
import type osrm from 'osrm';
import type * as Status from 'chaire-lib-common/lib/utils/Status';
import type * as RoutingService from 'chaire-lib-common/lib/services/routing/RoutingService';
import { type RoutingMode, routingModes } from 'chaire-lib-common/lib/config/routingModes';
import type { ValhallaMatchResults } from './Valhalla';
import ServerConfig from '../../config/ServerConfig';
import type { ValhallaEngineConfig } from '../../config/server.config';
import ValhallaMode from './ValhallaMode';

class ValhallaService {
    public getAvailableRoutingModes(): RoutingMode[] {
        const availableModes: RoutingMode[] = [];
        for (const modeName of ServerConfig.getAllModesForEngine('valhalla')) {
            if (!routingModes.includes(modeName as RoutingMode)) {
                console.warn(`Mode ${modeName} in Valhalla configuration is not a routing mode, ignoring`);
                continue;
            }

            const mode = modeName as RoutingMode;
            const modeConfig = ServerConfig.getRoutingEngineConfigForMode(
                mode,
                'valhalla'
            ) as ValhallaEngineConfig | undefined;
            if (modeConfig?.enabled === true) {
                availableModes.push(mode);
            }
        }
        return availableModes;
    }

    public getMode(mode: RoutingMode): ValhallaMode {
        const modeConfig = ServerConfig.getRoutingEngineConfigForMode(
            mode,
            'valhalla'
        ) as ValhallaEngineConfig | undefined;
        if (!modeConfig || modeConfig.enabled !== true) {
            throw new Error(`Valhalla engine is not enabled for routing mode ${mode}`);
        }
        if (modeConfig.port === null || modeConfig.port <= 0) {
            throw new Error(`Valhalla port is invalid for routing mode ${mode}`);
        }
        if (!modeConfig.costing) {
            throw new Error(`Valhalla costing is not configured for routing mode ${mode}`);
        }

        const host = modeConfig.host ?? '';
        return new ValhallaMode(mode, host, modeConfig.port, modeConfig.costing);
    }

    public isAvailable(mode: RoutingMode): Promise<boolean> {
        return this.getMode(mode).isAvailable();
    }

    public getSupportedCalculations(): RoutingService.RoutingCalculationMethod[] {
        return ['route', 'tableFrom', 'tableTo', 'isochrone'];
    }

    public route(params: RoutingService.RouteParameters): Promise<Status.Status<osrm.RouteResults>> {
        return this.getMode(params.mode).route(params);
    }

    public match(params: RoutingService.MapMatchParameters): Promise<Status.Status<ValhallaMatchResults>> {
        return this.getMode(params.mode).match(params);
    }

    public tableFrom(
        params: RoutingService.TableFromParameters
    ): Promise<Status.Status<RoutingService.TableResults>> {
        return this.getMode(params.mode).tableFrom(params);
    }

    public tableTo(params: RoutingService.TableToParameters): Promise<Status.Status<RoutingService.TableResults>> {
        return this.getMode(params.mode).tableTo(params);
    }

    public isochrone(
        params: RoutingService.IsochroneParameters
    ): Promise<Status.Status<RoutingService.IsochroneResults>> {
        return this.getMode(params.mode).isochrone(params);
    }
}

const instance = new ValhallaService();
Object.freeze(instance);

export default instance;
